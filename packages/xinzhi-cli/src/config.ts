import { chmodSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { randomUUID } from "node:crypto";
import { homedir } from "node:os";
import { join, resolve } from "node:path";
import { XinzhiXiezuoError } from "./errors.js";

export const DEFAULT_CLIENT_ID = "xinzhi-cli";
export const DEFAULT_SCOPES = "collaboration:read:v2 collaboration:write:v2 offline_access";
export const DEFAULT_REDIRECT_URI = "http://127.0.0.1:53682/callback";
/** Preferred environment variable for this Agent client product name. */
export const AGENT_CLIENT_ENV = "XINZHI_AGENT_CLIENT";
/** Backward-compatible alias for AGENT_CLIENT_ENV. */
export const CLIENT_NAME_ENV = "XINZHI_CLIENT_NAME";
export const CLIENT_INSTANCE_ID_ENV = "XINZHI_CLIENT_INSTANCE_ID";

/** Environment markers set by DeepSeek Harness for its child CLI processes. */
export const DSH_ENV_MARKERS = ["DSH_SESSION_ID", "DSH_HOME", "DSH_PROFILE", "DSH_PROFILE_DIR", "DSH_INSTALL_DIR"] as const;

/** Printed (stderr) when no explicit name, local default or DSH marker exists. */
export const AGENT_CLIENT_SETUP_HINT =
  "尚未设置 Agent 客户端，本次不发送 clientName，服务端会显示 Agent。设置方式：命令加 --agent-client <名字>（只覆盖本次），或设置 XINZHI_AGENT_CLIENT，或运行 xinzhi-cli login --client-name <名字> 写入本机默认。名字 1–24 个字符，可含内部单个空格（如 DSH、WorkBuddy、Codex、Claude Code）；DSH 环境会自动识别为 DSH。";

export interface CliConfig {
  apiBase?: string;
  organizationId?: string;
  clientId?: string;
  resource?: string;
  scopes?: string;
  redirectUri?: string;
  /** Optional Agent client product name (1–24 Unicode chars; server normalizes aliases). No default. */
  clientName?: string;
  /** Stable random instance id, stored per install × OS user (config file 0600). */
  clientInstanceId?: string;
  schemaDigests?: Record<string, string>;
  [key: string]: unknown;
}

export type CliClientNameSource = "option" | "env" | "legacy-env" | "config" | "dsh-environment" | "none";

export interface ResolvedCliClient {
  /** Undefined means "send no clientName header" (server displays Agent). */
  clientName?: string;
  clientNameSource: CliClientNameSource;
  clientVersion?: string;
  clientInstanceId: string;
}

const CLIENT_INSTANCE_ID = /^[A-Za-z0-9._:-]{1,128}$/u;

/** Resolve the client identity for this process. The instance id is generated
 * once with randomUUID and persisted in the per-OS-user config file; an
 * environment override applies to this process only and is never written.
 * Old agentBadgeId/agentDisplayName keys are ignored. */
export function configuredClientIdentity(
  config: CliConfig, environment: NodeJS.ProcessEnv = process.env, version?: string,
  options: { agentClient?: string } = {},
): ResolvedCliClient {
  // Explicit flag → XINZHI_AGENT_CLIENT → legacy XINZHI_CLIENT_NAME → local
  // config default → DSH environment auto-detection → absent (no header).
  const optionName = typeof options.agentClient === "string" ? options.agentClient.trim() : "";
  const envName = environment[AGENT_CLIENT_ENV]?.trim();
  const legacyName = environment[CLIENT_NAME_ENV]?.trim();
  const configName = typeof config.clientName === "string" ? config.clientName.trim() : "";
  const dshDetected = DSH_ENV_MARKERS.some(key => Boolean(environment[key]?.trim()));
  let clientName: string | undefined;
  let clientNameSource: CliClientNameSource = "none";
  if (optionName) { clientName = optionName; clientNameSource = "option"; }
  else if (envName) { clientName = envName; clientNameSource = "env"; }
  else if (legacyName) { clientName = legacyName; clientNameSource = "legacy-env"; }
  else if (configName) { clientName = configName; clientNameSource = "config"; }
  else if (dshDetected) { clientName = "DSH"; clientNameSource = "dsh-environment"; }
  const envInstance = environment[CLIENT_INSTANCE_ID_ENV]?.trim();
  let instanceId = envInstance && CLIENT_INSTANCE_ID.test(envInstance) ? envInstance : "";
  if (!instanceId) {
    instanceId = typeof config.clientInstanceId === "string" && CLIENT_INSTANCE_ID.test(config.clientInstanceId.trim())
      ? config.clientInstanceId.trim() : "";
  }
  if (!instanceId && !envInstance) {
    instanceId = randomUUID();
    config.clientInstanceId = instanceId;
    saveConfig(config);
  }
  if (!instanceId) instanceId = randomUUID();
  return { ...(clientName ? { clientName } : {}), clientNameSource,
    ...(version ? { clientVersion: version } : {}), clientInstanceId: instanceId };
}

export interface StoredCredential {
  apiBase: string;
  accessToken: string;
  tokenType?: string;
  refreshToken?: string;
  expiresAt?: number;
  tokenEndpoint?: string;
  authorizationEndpoint?: string;
  issuer?: string;
  clientId: string;
  resource: string;
  scope?: string;
}

export interface CredentialStore {
  version: 1;
  credentials: Record<string, StoredCredential>;
}

export function configDir(): string {
  return resolve(process.env.XINZHI_CLI_HOME || join(process.env.XDG_CONFIG_HOME || join(homedir(), ".config"), "xinzhi-cli"));
}

export function configPath(): string {
  return join(configDir(), "config.json");
}

export function credentialsPath(): string {
  return join(configDir(), "credentials.json");
}

function ensurePrivateDir() {
  mkdirSync(configDir(), { recursive: true, mode: 0o700 });
  try { chmodSync(configDir(), 0o700); } catch { /* best-effort on filesystems without POSIX modes */ }
}

function readJson<T>(file: string, fallback: T): T {
  try {
    const value = JSON.parse(readFileSync(file, "utf8"));
    return value && typeof value === "object" ? value as T : fallback;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return fallback;
    throw new XinzhiXiezuoError("CONFIG_INVALID", `无法读取本地配置文件：${file}`, { cause: error });
  }
}

function writePrivateJson(file: string, value: unknown) {
  ensurePrivateDir();
  writeFileSync(file, `${JSON.stringify(value, null, 2)}\n`, { mode: 0o600 });
  try { chmodSync(file, 0o600); } catch { /* best-effort */ }
}

export function loadConfig(): CliConfig {
  return readJson<CliConfig>(configPath(), {});
}

export function saveConfig(config: CliConfig): void {
  writePrivateJson(configPath(), config);
}

export function loadCredentialStore(): CredentialStore {
  const value = readJson<CredentialStore>(credentialsPath(), { version: 1, credentials: {} });
  return value.version === 1 && value.credentials && typeof value.credentials === "object"
    ? value : { version: 1, credentials: {} };
}

export function saveCredentialStore(store: CredentialStore): void {
  writePrivateJson(credentialsPath(), store);
}

export function loadCredential(apiBase: string): StoredCredential | undefined {
  return loadCredentialStore().credentials[normalizeApiBase(apiBase)];
}

export function saveCredential(credential: StoredCredential): void {
  const store = loadCredentialStore();
  store.credentials[normalizeApiBase(credential.apiBase)] = { ...credential, apiBase: normalizeApiBase(credential.apiBase) };
  saveCredentialStore(store);
}

export function removeCredential(apiBase: string): boolean {
  const store = loadCredentialStore();
  const key = normalizeApiBase(apiBase);
  const existed = Boolean(store.credentials[key]);
  delete store.credentials[key];
  if (existed) saveCredentialStore(store);
  return existed;
}

/** Accept an origin, a collaboration path, or the complete collaboration/v1 API base. */
export function normalizeApiBase(value: string): string {
  const raw = value.trim();
  if (!raw) throw new XinzhiXiezuoError("API_BASE_REQUIRED", "缺少 API 基址；请传入 --api-base 或设置 XINZHI_API_BASE。");
  let url: URL;
  try { url = new URL(raw); } catch {
    throw new XinzhiXiezuoError("API_BASE_INVALID", `API 基址不是有效 URL：${raw}`);
  }
  let pathname = url.pathname.replace(/\/+$/u, "");
  if (!pathname) pathname = "/api/collaboration/v1";
  else if (pathname.endsWith("/collaboration")) pathname += "/v1";
  url.pathname = pathname;
  url.search = "";
  url.hash = "";
  return url.toString().replace(/\/+$/u, "");
}

/** Standard collaboration resource: .../api/collaboration (without /v1 or /mcp). */
export function defaultResourceFor(apiBase: string): string {
  const url = new URL(normalizeApiBase(apiBase));
  url.pathname = url.pathname.replace(/\/v1$/u, "") || "/";
  url.search = ""; url.hash = "";
  return url.toString().replace(/\/+$/u, "");
}

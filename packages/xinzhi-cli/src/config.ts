import { chmodSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join, resolve } from "node:path";
import { XinzhiXiezuoError } from "./errors.js";

export const DEFAULT_CLIENT_ID = "xinzhi-cli";
export const DEFAULT_SCOPES = "collaboration:read:v2 collaboration:write:v2 offline_access";
export const DEFAULT_REDIRECT_URI = "http://127.0.0.1:53682/callback";
export const AGENT_BADGE_ID_ENV = "XINZHI_AGENT_BADGE_ID";
export const AGENT_DISPLAY_NAME_ENV = "XINZHI_AGENT_DISPLAY_NAME";

export interface CliConfig {
  apiBase?: string;
  organizationId?: string;
  clientId?: string;
  resource?: string;
  scopes?: string;
  redirectUri?: string;
  /** Default Agent badge id for this machine (login --agent-badge-id). */
  agentBadgeId?: string;
  /** Default Agent display name for agents not registered in the badge catalog. */
  agentDisplayName?: string;
  schemaDigests?: Record<string, string>;
  [key: string]: unknown;
}

export interface ResolvedCliAgent {
  badgeId?: string;
  displayName?: string;
}

/**
 * Environment variables describe the Agent for one CLI process and win over the
 * local login default as a whole group (one Agent per process can still differ
 * from the stored default). Empty values are treated as absent.
 */
export function configuredAgent(config: CliConfig, environment: NodeJS.ProcessEnv = process.env): ResolvedCliAgent {
  const envBadgeId = environment[AGENT_BADGE_ID_ENV]?.trim();
  const envDisplayName = environment[AGENT_DISPLAY_NAME_ENV]?.trim();
  if (envBadgeId || envDisplayName) {
    return { ...(envBadgeId ? { badgeId: envBadgeId } : {}), ...(envDisplayName ? { displayName: envDisplayName } : {}) };
  }
  const badgeId = typeof config.agentBadgeId === "string" ? config.agentBadgeId.trim() : "";
  const displayName = typeof config.agentDisplayName === "string" ? config.agentDisplayName.trim() : "";
  return { ...(badgeId ? { badgeId } : {}), ...(displayName ? { displayName } : {}) };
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

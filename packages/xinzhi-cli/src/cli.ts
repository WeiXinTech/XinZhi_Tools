#!/usr/bin/env node
import { existsSync, readFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { homedir } from "node:os";
import { dirname, isAbsolute, join, resolve } from "node:path";
import {
  DEFAULT_CLIENT_ID, DEFAULT_REDIRECT_URI, DEFAULT_SCOPES, configDir, configuredAgent, defaultResourceFor, loadConfig, loadCredential,
  normalizeApiBase, removeCredential, saveConfig, saveCredential, type CliConfig, type StoredCredential,
} from "./config.js";
import { XiezuoClient, newOperationIdentity, type ShowResult, type StepReadResult } from "./client.js";
import { XinzhiXiezuoError } from "./errors.js";
import { loginWithBrowser, refreshCredential } from "./oauth.js";
import { bundledSkillVersion, cliVersion, readSkillFile, type XinzhiProduct } from "./version.js";
import {
  checkVersions, cachedVersionWarnings, detectInstallSource, isGitCheckoutInstall, versionCachePath,
  artifactFingerprintPath, recordArtifactFingerprint,
  type ExplicitVersionSource, type ProductVersionStatus, type VersionCheckReport,
} from "./version-check.js";
import { downloadVerifiedFile, replaceFileAtomically, UpgradeError } from "./upgrade.js";

type OptionValue = string | boolean;
interface ParsedArgs { positionals: string[]; opts: Record<string, OptionValue>; }
const booleanFlags = new Set(["json", "help", "version", "no-browser", "accept", "sync-pin", "dry-run",
  "yes", "skill", "offline", "refresh", "download-only"]);

function parseArgs(argv: string[]): ParsedArgs {
  const positionals: string[] = [];
  const opts: Record<string, OptionValue> = {};
  for (let index = 0; index < argv.length; index++) {
    const arg = argv[index] as string;
    if (arg === "--") { positionals.push(...argv.slice(index + 1)); break; }
    if (arg === "-h") { opts.help = true; continue; }
    if (arg === "-j") { opts.json = true; continue; }
    if (arg === "-v") { opts.version = true; continue; }
    if (!arg.startsWith("--")) { positionals.push(arg); continue; }
    const equals = arg.indexOf("=");
    const name = arg.slice(2, equals < 0 ? undefined : equals).trim();
    if (!name) throw new XinzhiXiezuoError("ARGUMENT_ERROR", "无法识别空选项。");
    if (equals >= 0) { opts[name] = arg.slice(equals + 1); continue; }
    if (booleanFlags.has(name)) { opts[name] = true; continue; }
    const value = argv[index + 1];
    if (value === undefined) throw new XinzhiXiezuoError("ARGUMENT_ERROR", `选项 --${name} 缺少值。`);
    opts[name] = value;
    index++;
  }
  return { positionals, opts };
}

function option(opts: Record<string, OptionValue>, name: string): string | undefined {
  const value = opts[name];
  return typeof value === "string" ? value : undefined;
}
function flag(opts: Record<string, OptionValue>, name: string): boolean {
  return opts[name] === true || opts[name] === "true";
}
function requirePosition(positionals: string[], index: number, label: string): string {
  const value = positionals[index];
  if (!value) throw new XinzhiXiezuoError("ARGUMENT_ERROR", `缺少${label}。`);
  return value;
}

function packageVersion(): string {
  const value = JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8")) as { version?: string };
  return value.version ?? "0.0.0";
}
function versionText(): string { return `xinzhi-cli ${packageVersion()}`; }

function emit(json: boolean, value: unknown, human?: () => void): void {
  if (json) { process.stdout.write(`${JSON.stringify(value, null, 2)}\n`); return; }
  if (human) human();
  else process.stdout.write(`${JSON.stringify(value, null, 2)}\n`);
}
function failure(error: unknown, json: boolean, hints?: string[]): number {
  const value = error instanceof XinzhiXiezuoError
    ? { code: error.code, message: error.message, ...(error.status ? { status: error.status } : {}), ...(error.operationId ? { operationId: error.operationId } : {}) }
    : { code: "INTERNAL_ERROR", message: error instanceof Error ? error.message : String(error) };
  if (json) process.stderr.write(`${JSON.stringify({ error: value, ...(hints?.length ? { upgrade: { hints } } : {}) })}\n`);
  else {
    process.stderr.write(`错误：${value.message}\n`);
    for (const hint of hints ?? []) process.stderr.write(`提示：${hint}\n`);
  }
  return 1;
}

function readInput(path: string): string {
  try { return path === "-" ? readFileSync(0, "utf8") : readFileSync(path, "utf8"); }
  catch (error) { throw new XinzhiXiezuoError("FILE_UNREADABLE", `无法读取输入文件：${path}`, { cause: error }); }
}
function textFromOptions(opts: Record<string, OptionValue>): string {
  const inline = option(opts, "text");
  const file = option(opts, "text-file");
  if (inline !== undefined && file !== undefined) throw new XinzhiXiezuoError("ARGUMENT_ERROR", "--text 与 --text-file 只能选一个。");
  if (inline === undefined && file === undefined) {
    throw new XinzhiXiezuoError("PROGRESS_TEXT_REQUIRED", "缺少进展文本：请传入 --text 或 --text-file（- 表示 stdin）。");
  }
  const text = inline ?? readInput(file as string);
  if (text.length === 0) throw new XinzhiXiezuoError("PROGRESS_TEXT_REQUIRED", "进展文本不能为空。");
  return text;
}

function baseConfig(opts: Record<string, OptionValue>, config = loadConfig()): string {
  const raw = option(opts, "api-base")?.trim() || process.env.XINZHI_API_BASE?.trim() || config.apiBase;
  if (!raw) throw new XinzhiXiezuoError("API_BASE_REQUIRED", "缺少 API 基址：请运行 xinzhi-cli login --api-base <协作 API 基址>，或传入 --api-base / 设置 XINZHI_API_BASE。");
  return normalizeApiBase(raw);
}

interface Context { client: XiezuoClient; apiBase: string; json: boolean; }

async function contextFor(opts: Record<string, OptionValue>, options: { needOrg?: boolean; acceptSchemaDrift?: boolean } = {}): Promise<Context> {
  const config = loadConfig();
  const apiBase = baseConfig(opts, config);
  let credential = loadCredential(apiBase);
  if (!credential) throw new XinzhiXiezuoError("NOT_LOGGED_IN", `尚未登录：请运行 xinzhi-cli login --api-base ${apiBase}。`);
  if (credential.expiresAt !== undefined && credential.expiresAt - Date.now() < 60_000 && credential.refreshToken) {
    try { credential = await refreshCredential(credential); saveCredential(credential); }
    catch (error) { throw new XinzhiXiezuoError("OAUTH_REAUTH_REQUIRED", "登录已过期且刷新失败，请重新运行 xinzhi-cli login。", { cause: error }); }
  }
  let organizationId = option(opts, "org")?.trim() || process.env.XINZHI_ORG_ID?.trim() || config.organizationId || undefined;
  const agent = configuredAgent(config);
  if (options.needOrg && !organizationId) {
    const probe = new XiezuoClient({ apiBase, accessToken: credential.accessToken, agent, invocationChannel: "cli" });
    const organizations = await probe.organizations();
    if (organizations.items.length === 1) {
      organizationId = organizations.items[0]!.id;
      saveConfig({ ...config, organizationId });
    } else {
      throw new XinzhiXiezuoError("ORGANIZATION_REQUIRED",
        `请选择企业：在命令中加 --org <id>。可用企业：${organizations.items.map(item => `${item.name}=${item.id}`).join("；") || "无"}`);
    }
  }
  const client = new XiezuoClient({
    apiBase, organizationId, accessToken: credential.accessToken,
    agent, invocationChannel: "cli",
    lastSeenSchemaDigest: config.schemaDigests?.[apiBase], acceptSchemaDrift: options.acceptSchemaDrift,
    cliVersion: cliVersion(), skillVersion: currentSkillVersion(opts).version,
    onWarning: message => process.stderr.write(`提示：${message}\n`),
    onUnauthorized: async () => {
      const latest = loadCredential(apiBase);
      if (!latest) return undefined;
      try { const refreshed = await refreshCredential(latest); saveCredential(refreshed); return refreshed.accessToken; }
      catch { process.stderr.write("提示：登录凭据刷新失败，请重新运行 xinzhi-cli login。\n"); return undefined; }
    },
  });
  return { client, apiBase, json: flag(opts, "json") };
}

function rememberSchemaDigest(context: Context): void {
  const digest = context.client.verifiedSchemaDigest;
  if (!digest || context.client.schemaDrift) return;
  const config = loadConfig();
  saveConfig({ ...config, schemaDigests: { ...(config.schemaDigests ?? {}), [context.apiBase]: digest } });
}

const VERSION_SOURCES = ["platform", "github-release", "npm"] as const;
const VERSION_ERROR_CODES = new Set(["CLIENT_UPGRADE_REQUIRED", "SCHEMA_DIGEST_MISMATCH", "SCHEMA_DRIFT_UPGRADE_REQUIRED"]);

function versionSource(opts: Record<string, OptionValue>): ExplicitVersionSource | undefined {
  const raw = option(opts, "source")?.trim();
  if (!raw) return undefined;
  if (raw === "platform" || raw === "github-release" || raw === "npm") return raw;
  throw new XinzhiXiezuoError("ARGUMENT_ERROR", `未知的 --source：${raw}。可选：platform、github-release、npm。`);
}

function skillCandidates(): string[] {
  const cwd = process.cwd();
  const home = homedir();
  return [
    join(cwd, "skills", "xinzhi", "SKILL.md"),
    join(cwd, ".agents", "skills", "xinzhi", "SKILL.md"),
    join(cwd, ".claude", "skills", "xinzhi", "SKILL.md"),
    join(cwd, ".codex", "skills", "xinzhi", "SKILL.md"),
    join(home, ".agents", "skills", "xinzhi", "SKILL.md"),
    join(home, ".claude", "skills", "xinzhi", "SKILL.md"),
    join(home, ".codex", "skills", "xinzhi", "SKILL.md"),
    join(configDir(), "skills", "xinzhi", "SKILL.md"),
  ];
}

function legacySkillCandidates(): string[] {
  return skillCandidates().map(path => path.replace(/\/xinzhi\/SKILL\.md$/u, "/xinzhi-xiezuo/SKILL.md"));
}

interface ResolvedSkillPath {
  path?: string;
  exists: boolean;
  selectedBy: "option" | "env" | "config" | "candidate" | "none";
  candidates: string[];
  legacy: string[];
}

function resolveSkillPath(opts: Record<string, OptionValue>): ResolvedSkillPath {
  const candidates = skillCandidates();
  const legacy = legacySkillCandidates();
  const explicit = option(opts, "skill-file")?.trim();
  const env = process.env.XINZHI_SKILL_FILE?.trim();
  const configured = typeof loadConfig().skillFile === "string" ? String(loadConfig().skillFile).trim() : "";
  let path: string | undefined;
  let selectedBy: ResolvedSkillPath["selectedBy"] = "none";
  if (explicit) { path = resolve(explicit); selectedBy = "option"; }
  else if (env) { path = resolve(env); selectedBy = "env"; }
  else if (configured) { path = resolve(configured); selectedBy = "config"; }
  else {
    const found = candidates.find(candidate => existsSync(candidate));
    if (found) { path = found; selectedBy = "candidate"; }
  }
  return { path, exists: Boolean(path && existsSync(path)), selectedBy, candidates, legacy };
}

function currentSkillVersion(opts: Record<string, OptionValue>): { version: string; path: string | null; origin: "file" | "bundled" } {
  const resolved = resolveSkillPath(opts);
  if (resolved.path && resolved.exists) {
    const read = readSkillFile(resolved.path);
    if (read?.version) return { version: read.version, path: resolved.path, origin: "file" };
  }
  return { version: process.env.XINZHI_SKILL_VERSION?.trim() || bundledSkillVersion(), path: resolved.path ?? null, origin: "bundled" };
}

function configuredFallbackSources(): ExplicitVersionSource[] | undefined {
  const raw = loadConfig().fallbackSources;
  if (!Array.isArray(raw)) return undefined;
  const sources = raw.filter((item): item is ExplicitVersionSource => item === "platform" || item === "github-release" || item === "npm");
  return sources.length > 1 ? sources : undefined;
}

interface VersionCheckEnvironment {
  apiBase?: string;
  accessToken?: string;
  installSource: ReturnType<typeof detectInstallSource>;
  source?: ExplicitVersionSource;
  fallbackSources?: ExplicitVersionSource[];
  skill: { version: string; path: string | null; origin: "file" | "bundled" };
  resolvedSkill: ResolvedSkillPath;
}

function versionCheckEnvironment(opts: Record<string, OptionValue>, useInstallSource = false): VersionCheckEnvironment {
  const config = loadConfig();
  let apiBase: string | undefined;
  try { apiBase = baseConfig(opts, config); }
  catch { apiBase = config.apiBase ? (() => { try { return normalizeApiBase(config.apiBase as string); } catch { return undefined; } })() : undefined; }
  let accessToken: string | undefined;
  if (apiBase) { try { accessToken = loadCredential(apiBase)?.accessToken; } catch { /* best effort */ } }
  const installSource = detectInstallSource();
  const explicit = versionSource(opts);
  const fallbackSources = explicit ? undefined : configuredFallbackSources();
  const source = explicit ?? (useInstallSource && (installSource === "npm" || installSource === "github-release")
    ? installSource : fallbackSources ? undefined : "platform");
  return { apiBase, accessToken, installSource, source, fallbackSources, skill: currentSkillVersion(opts), resolvedSkill: resolveSkillPath(opts) };
}

function productSummaryLine(label: string, status: ProductVersionStatus): string {
  if (status.state === "unknown") {
    return `${label} ${status.current} · 版本未知（来源不可达或无缓存，不影响正常使用）`;
  }
  const sameVersionChanged = status.artifactChanged && status.latest === status.current;
  const suffix = status.state === "upgrade-required" ? "低于最低兼容版本，需升级（不兼容写入会被阻止）"
    : sameVersionChanged ? "同版本制品已变（版本没变但 SHA-256 不同，可重新安装）"
      : status.state === "update-available" ? `有新版本 ${status.latest}（仍兼容，可升级）`
        : `已是最新（${status.latest}）`;
  return `${label} ${status.current} · ${suffix}${status.minimumCompatible ? ` · 最低兼容 ${status.minimumCompatible}` : ""}`;
}

function humanVersionReport(report: VersionCheckReport): void {
  process.stdout.write(`版本来源：${report.source}${report.usedCache ? "（本地缓存）" : ""}${report.stale ? " · 已过期" : ""}\n`);
  process.stdout.write(`${productSummaryLine("xinzhi-cli", report.products.cli)}\n`);
  process.stdout.write(`${productSummaryLine("xinzhi Skill", report.products.skill)}\n`);
  process.stdout.write(`安装来源：${report.installSource}\n`);
  if (report.authoritative === false && report.ok) process.stdout.write("注意：以下来源结果仅供参考，未据以宣布必须更新。\n");
  for (const failure of report.failures) process.stderr.write(`提示：${failure.source} 检查失败（${failure.code}）：${failure.message}\n`);
  for (const warning of report.warnings) process.stderr.write(`提示：${warning}\n`);
  if (report.products.cli.state === "upgrade-required" || report.products.skill.state === "upgrade-required"
    || report.products.cli.state === "update-available" || report.products.skill.state === "update-available") {
    process.stdout.write(`更新：跑 ${report.update.cli}（CLI）或 ${report.update.skill}（Skill）\n`);
  }
}

function doctorDiagnostics(env: VersionCheckEnvironment): Record<string, unknown> {
  const legacy = env.resolvedSkill.legacy.filter(path => existsSync(path));
  return {
    configDir: configDir(), apiBase: env.apiBase ?? null, versionCachePath: versionCachePath(),
    artifactFingerprintPath: artifactFingerprintPath(),
    installSource: env.installSource, gitCheckout: isGitCheckoutInstall(),
    skill: { version: env.skill.version, path: env.skill.path, origin: env.skill.origin,
      candidates: env.resolvedSkill.candidates, legacyPaths: legacy },
    updateCommands: {
      cli: "xinzhi-cli upgrade",
      skill: env.skill.path
        ? `xinzhi-cli upgrade --skill --skill-file "${env.skill.path}"`
        : "xinzhi-cli upgrade --skill --skill-file <当前 SKILL.md 路径>",
    },
  };
}

async function doctorCommand(opts: Record<string, OptionValue>, json: boolean): Promise<number> {
  const env = versionCheckEnvironment(opts, true);
  const report = await checkVersions({
    source: env.source, fallbackSources: env.fallbackSources, apiBase: env.apiBase, accessToken: env.accessToken,
    cliCurrent: cliVersion(), skillCurrent: env.skill.version,
    force: flag(opts, "refresh"), cacheOnly: flag(opts, "offline"),
    githubRepository: option(opts, "repository"),
  });
  const payload = { ...report, doctor: doctorDiagnostics(env) };
  emit(json, payload, () => {
    humanVersionReport(report);
    const diagnostics = payload.doctor;
    process.stdout.write(`配置目录：${diagnostics.configDir}\n`);
    process.stdout.write(`Skill 路径：${env.skill.path ?? "未找到（可用 --skill-file 指定）"} · 版本来源 ${env.skill.origin}\n`);
    const legacy = env.resolvedSkill.legacy.filter(path => existsSync(path));
    for (const path of legacy) process.stderr.write(`提示：发现旧目录 Skill ${path}；请迁移到 skills/xinzhi/SKILL.md 并删除旧副本，避免重复加载。\n`);
    if (env.installSource === "git") process.stderr.write("提示：当前是源码/git 安装；升级器不会自动覆盖，请自行 git pull 后重新构建安装。\n");
  });
  return 0;
}

async function checkCommand(opts: Record<string, OptionValue>, json: boolean): Promise<number> {
  const env = versionCheckEnvironment(opts, true);
  const report = await checkVersions({
    source: env.source, fallbackSources: env.fallbackSources, apiBase: env.apiBase, accessToken: env.accessToken,
    cliCurrent: cliVersion(), skillCurrent: env.skill.version,
    force: !flag(opts, "offline"), cacheOnly: flag(opts, "offline"),
    githubRepository: option(opts, "repository"),
  });
  emit(json, report, () => humanVersionReport(report));
  return 0;
}

async function confirmUpgrade(plan: string, opts: Record<string, OptionValue>): Promise<boolean> {
  if (flag(opts, "yes")) return true;
  if (!process.stdin.isTTY) {
    throw new XinzhiXiezuoError("CONFIRMATION_REQUIRED", "需要显式确认：请加 --yes，或在交互终端重跑。下载校验后才会写入，不会静默覆盖。");
  }
  const readline = await import("node:readline/promises");
  const rl = readline.createInterface({ input: process.stdin, output: process.stderr });
  try {
    const answer = (await rl.question(`${plan}\n确认更新？[y/N] `)).trim().toLowerCase();
    return answer === "y" || answer === "yes";
  } finally { rl.close(); }
}

function pickReleaseFile(files: { name: string; url: string; sha256: string | null; size: number | null; integrity?: string | null }[], product: XinzhiProduct) {
  const found = files.find(file => product === "cli" ? /\.tgz$/u.test(file.name) : /(^|\/)xinzhi-SKILL\.md$/u.test(file.name));
  if (!found) throw new XinzhiXiezuoError("RELEASE_FILE_MISSING", `版本清单没有 ${product === "cli" ? "xinzhi-cli tgz" : "xinzhi-SKILL.md"} 文件；未下载。`);
  return found;
}

async function upgradeCommand(opts: Record<string, OptionValue>, json: boolean): Promise<number> {
  const skillMode = flag(opts, "skill");
  const product: XinzhiProduct = skillMode ? "skill" : "cli";
  const env = versionCheckEnvironment(opts, true);
  if (!skillMode && env.installSource === "git") {
    throw new XinzhiXiezuoError("GIT_INSTALL_MANUAL_UPDATE",
      "当前是源码/git 安装：更新器不会自动覆盖。请自行 git pull，再运行 npm run build -w @weixintech/xinzhi-cli 并重新安装。");
  }
  const report = await checkVersions({
    source: env.source, fallbackSources: env.fallbackSources, apiBase: env.apiBase, accessToken: env.accessToken,
    cliCurrent: cliVersion(), skillCurrent: env.skill.version,
    force: true, githubRepository: option(opts, "repository"),
  });
  const status = report.products[product];
  if (!report.ok || status.state === "unknown") {
    throw new XinzhiXiezuoError("VERSION_UNKNOWN",
      `无法从 ${report.source} 获取版本清单；未下载、未写入。可换 --source platform|github-release|npm 重试，或稍后再试。`);
  }
  if (status.state === "current" && !status.artifactChanged) {
    emit(json, { product, current: status.current, latest: status.latest, updated: false, source: report.source },
      () => process.stdout.write(`${product === "cli" ? "xinzhi-cli" : "xinzhi Skill"} ${status.current} 已是最新版本。\n`));
    return 0;
  }
  if (status.state === "upgrade-required" && report.source !== "platform") {
    // Only the deployed platform's manifest is authoritative for the compatibility floor.
    process.stderr.write("提示：非平台来源不设最低兼容门槛；本次只按版本号判断。\n");
  }
  const file = pickReleaseFile(status.files, product);
  let targetPath: string | undefined;
  if (skillMode) {
    if (!env.resolvedSkill.path) {
      throw new XinzhiXiezuoError("SKILL_PATH_REQUIRED",
        `未找到当前 Skill 文件；请用 --skill-file <path> 指定你正在读取的 SKILL.md。候选：${env.resolvedSkill.candidates.join("；") || "无"}`);
    }
    targetPath = env.resolvedSkill.path;
  }
  const plan = {
    product, current: status.current, latest: status.latest, minimumCompatible: status.minimumCompatible,
    source: report.source, installSource: env.installSource, artifactChanged: status.artifactChanged,
    file: { name: file.name, url: file.url, sha256: file.sha256, size: file.size },
    ...(targetPath ? { target: targetPath } : { install: `npm install --global <下载的 ${file.name}>` }),
  };
  const sameVersionChanged = status.artifactChanged && status.latest === status.current;
  const changeNote = sameVersionChanged ? "（同版本制品已变，需重新安装）" : "";
  if (flag(opts, "dry-run")) {
    emit(json, { ...plan, dryRun: true, updated: false }, () => {
      process.stdout.write(`将更新 ${product === "cli" ? "xinzhi-cli" : "xinzhi Skill"}：${status.current} → ${status.latest}${changeNote}\n来源：${report.source}\n文件：${file.name} · SHA-256 ${file.sha256 ?? "（仅 npm integrity）"}\n`);
      if (targetPath) process.stdout.write(`目标：${targetPath}\n`);
    });
    return 0;
  }
  const approved = await confirmUpgrade(
    `将更新 ${product === "cli" ? "xinzhi-cli" : "xinzhi Skill"} ${status.current} → ${status.latest}${changeNote}\n来源：${report.source} · 文件：${file.name}\nSHA-256：${file.sha256 ?? "（来源仅提供 npm integrity，将校验 sha512）"}`, opts);
  if (!approved) {
    emit(json, { ...plan, updated: false, cancelled: true }, () => process.stdout.write("已取消，未写入。\n"));
    return 0;
  }
  let downloaded: Awaited<ReturnType<typeof downloadVerifiedFile>>;
  try { downloaded = await downloadVerifiedFile(file); }
  catch (error) {
    if (error instanceof UpgradeError) throw new XinzhiXiezuoError(error.code, error.message);
    throw error;
  }
  try {
    if (flag(opts, "download-only")) {
      const destination = option(opts, "dest") ? resolve(option(opts, "dest") as string) : process.cwd();
      const written = replaceFileAtomically(join(destination, file.name), downloaded);
      emit(json, { product, updated: false, downloaded: written, sha256: downloaded.sha256, source: report.source },
        () => process.stdout.write(`已下载并校验：${written.path}\n`));
      return 0;
    }
    if (skillMode) {
      const written = replaceFileAtomically(targetPath as string, downloaded);
      saveConfig({ ...loadConfig(), installSource: report.source, skillFile: written.path });
      recordArtifactFingerprint("skill", { version: status.latest ?? status.current, sha256: downloaded.sha256,
        source: report.source, fileName: file.name, recordedAt: new Date().toISOString() });
      emit(json, { ...plan, updated: true, path: written.path, sha256: downloaded.sha256 },
        () => process.stdout.write(`xinzhi Skill 已更新到 ${status.latest}：${written.path}\nSHA-256 ${downloaded.sha256}\n`));
      return 0;
    }
    const npm = process.platform === "win32" ? "npm.cmd" : "npm";
    const install = spawnSync(npm, ["install", "--global", downloaded.path], { encoding: "utf8", stdio: json ? "pipe" : "inherit" });
    if (install.status !== 0) {
      const kept = replaceFileAtomically(join(configDir(), "downloads", file.name), downloaded);
      throw new XinzhiXiezuoError("CLI_INSTALL_FAILED",
        `下载与 SHA-256 校验通过，但 npm install -g 失败；可手动运行 npm install --global ${kept.path}`);
    }
    saveConfig({ ...loadConfig(), installSource: report.source });
    recordArtifactFingerprint("cli", { version: status.latest ?? status.current, sha256: downloaded.sha256,
      source: report.source, fileName: file.name, recordedAt: new Date().toISOString() });
    emit(json, { ...plan, updated: true, sha256: downloaded.sha256 },
      () => process.stdout.write(`xinzhi-cli 已更新到 ${status.latest}。\n`));
    return 0;
  } finally {
    downloaded.cleanup();
  }
}

async function versionErrorGuidance(error: unknown, opts: Record<string, OptionValue>): Promise<string[] | undefined> {
  if (!(error instanceof XinzhiXiezuoError) || !VERSION_ERROR_CODES.has(error.code)) return undefined;
  const hints: string[] = [];
  try {
    const env = versionCheckEnvironment(opts, true);
    if (env.apiBase) {
      const report = await checkVersions({ source: "platform", apiBase: env.apiBase, accessToken: env.accessToken,
        cliCurrent: cliVersion(), skillCurrent: env.skill.version, force: true, timeoutMs: 1500 });
      if (report.ok) {
        hints.push(`已刷新版本缓存：xinzhi-cli ${report.products.cli.current}，最低兼容 ${report.products.cli.minimumCompatible ?? "未知"}，最新 ${report.products.cli.latest ?? "未知"}。`);
        if (report.products.cli.state === "upgrade-required" || report.products.cli.state === "update-available") {
          hints.push("可运行 xinzhi-cli upgrade（先提示并校验 SHA256，不会静默覆盖）。");
        }
      }
    }
  } catch { /* guidance must never hide the original error */ }
  hints.push("可运行 xinzhi-cli check 查看版本与更新指引；xinzhi-cli upgrade 更新 CLI。");
  if (error.code !== "SCHEMA_DIGEST_MISMATCH") hints.push("核对平台 schema 后可运行 xinzhi-cli xiezuo schema --accept（确认前不要绕过）。");
  return hints;
}

/** Local-only prompt from the 24h cache; never touches the network and never blocks. */
function printCachedVersionHints(opts: Record<string, OptionValue>): void {
  try {
    const config = loadConfig();
    let apiBase: string | undefined;
    try { apiBase = baseConfig(opts, config); } catch { apiBase = undefined; }
    for (const warning of cachedVersionWarnings({ apiBase, skillCurrent: currentSkillVersion(opts).version })) {
      process.stderr.write(`提示：${warning}\n`);
    }
  } catch { /* hints are optional */ }
}

async function loginCommand(opts: Record<string, OptionValue>, json: boolean): Promise<number> {
  const previous = loadConfig();
  const apiBase = baseConfig(opts, previous);
  const clientId = option(opts, "client-id") ?? previous.clientId ?? DEFAULT_CLIENT_ID;
  const resource = option(opts, "resource") ?? (previous.apiBase && normalizeApiBase(previous.apiBase) === apiBase ? previous.resource : undefined) ?? defaultResourceFor(apiBase);
  const scope = option(opts, "scope") ?? previous.scopes ?? DEFAULT_SCOPES;
  let redirectUri = option(opts, "redirect-uri") ?? previous.redirectUri ?? DEFAULT_REDIRECT_URI;
  const port = option(opts, "redirect-port");
  if (port !== undefined) {
    if (!/^\d{1,5}$/u.test(port)) throw new XinzhiXiezuoError("ARGUMENT_ERROR", "--redirect-port 必须是 1–65535 的整数。");
    const url = new URL(redirectUri); url.port = port; redirectUri = url.toString();
  }
  const requestedOrg = option(opts, "org");
  const agentBadgeOption = option(opts, "agent-badge-id");
  const agentDisplayNameOption = option(opts, "agent-display-name");
  const credential = await loginWithBrowser({ apiBase, clientId, redirectUri, scope, resource, noBrowser: flag(opts, "no-browser"),
    announce: json ? url => process.stderr.write(`请在浏览器完成授权：\n${url}\n`) : undefined });
  saveCredential(credential);
  const savedConfig: CliConfig = { ...previous, apiBase, clientId, resource, scopes: scope, redirectUri,
    ...(requestedOrg ? { organizationId: requestedOrg } : {}) };
  if (agentBadgeOption !== undefined) {
    if (agentBadgeOption.trim()) savedConfig.agentBadgeId = agentBadgeOption.trim(); else delete savedConfig.agentBadgeId;
  }
  if (agentDisplayNameOption !== undefined) {
    if (agentDisplayNameOption.trim()) savedConfig.agentDisplayName = agentDisplayNameOption.trim(); else delete savedConfig.agentDisplayName;
  }
  saveConfig(savedConfig);
  let organizations: { id: string; name: string }[] = [];
  let schemaDigest: string | undefined;
  const warnings: string[] = [];
  try {
    const client = new XiezuoClient({ apiBase, accessToken: credential.accessToken,
      agent: configuredAgent(loadConfig()), invocationChannel: "cli",
      onWarning: message => warnings.push(message) });
    await client.verifySchema();
    schemaDigest = client.verifiedSchemaDigest;
    const found = await client.organizations();
    organizations = found.items.map(item => ({ id: item.id, name: item.name }));
    const config = loadConfig();
    if (schemaDigest && !client.schemaDrift) saveConfig({ ...config, schemaDigests: { ...(config.schemaDigests ?? {}), [apiBase]: schemaDigest } });
    if (requestedOrg) {
      if (!organizations.some(item => item.id === requestedOrg)) warnings.push("指定的 --org 不在当前授权企业列表中。");
    } else if (organizations.length === 1) {
      saveConfig({ ...loadConfig(), organizationId: organizations[0]!.id });
    }
  } catch (error) {
    warnings.push(`登录凭据已保存，但能力/企业发现失败：${error instanceof Error ? error.message : String(error)}`);
  }
  const finalConfig = loadConfig();
  const finalAgent = configuredAgent(finalConfig);
  const payload = { authenticated: true, apiBase, resource, clientId, organizationId: finalConfig.organizationId ?? null,
    agentBadgeId: finalAgent.badgeId ?? null, agentDisplayName: finalAgent.displayName ?? null,
    organizations, ...(schemaDigest ? { schemaDigest } : {}), warnings };
  emit(json, payload, () => {
    process.stdout.write(`登录成功：${apiBase}\n`);
    if (payload.organizationId) process.stdout.write(`已选择企业：${payload.organizationId}\n`);
    if (finalAgent.badgeId) process.stdout.write(`当前 Agent 徽标：${finalAgent.badgeId}\n`);
    if (finalAgent.displayName) process.stdout.write(`当前 Agent 显示名：${finalAgent.displayName}\n`);
    if (organizations.length > 1 && !requestedOrg) process.stdout.write(`可选企业：\n${organizations.map(item => `  ${item.name}  ${item.id}`).join("\n")}\n请在命令中加 --org <id> 或重新登录。\n`);
    for (const warning of warnings) process.stderr.write(`提示：${warning}\n`);
  });
  return 0;
}

async function schemaCommand(opts: Record<string, OptionValue>, json: boolean): Promise<number> {
  const accept = flag(opts, "accept");
  const context = await contextFor(opts, { needOrg: false, acceptSchemaDrift: accept });
  const capabilities = await context.client.verifySchema();
  if (accept) {
    const config = loadConfig();
    saveConfig({ ...config, schemaDigests: { ...(config.schemaDigests ?? {}), [context.apiBase]: capabilities.schemaDigest } });
  } else rememberSchemaDigest(context);
  const payload = { schemaVersion: capabilities.schemaVersion, schemaDigest: capabilities.schemaDigest,
    schemaUrl: capabilities.schemaUrl, guideVersion: capabilities.writebackGuide.version,
    drift: context.client.schemaDrift ?? null };
  emit(json, payload, () => process.stdout.write(`schemaDigest ${payload.schemaDigest}\nwritebackGuide ${payload.guideVersion}\n${accept ? "已接受当前 schema。\n" : ""}`));
  return 0;
}

function humanGuide(guide: { version: string; content: string }): void {
  process.stdout.write(`${guide.content}\n\n[writebackGuide ${guide.version}]\n`);
}
function humanShow(value: ShowResult): void {
  process.stdout.write(`${value.name} (${value.taskId})\nworkflow ${value.workflow.revision} · guide ${value.guideVersion} · capturedAt ${value.capturedAt}\n`);
  for (const step of value.steps) {
    const status = step.statusLabel ?? step.statusRaw ?? "状态未提供";
    process.stdout.write(`${step.placementId}  ${step.name}  [${status}]  progress=${step.progress ?? ""}\n`);
  }
  for (const warning of value.warnings) process.stderr.write(`提示：${warning}\n`);
}
function humanStepRead(value: StepReadResult): void {
  process.stdout.write(`${value.name} (${value.objectId}) · revision ${value.contentRevision}\n状态：${value.statusLabel ?? value.statusRaw ?? "状态未提供"}\n最新进展：${value.progress}\n`);
  if (value.category) {
    process.stdout.write(`\n[${value.label ?? value.category}] ${value.range?.totalBytes ?? 0} bytes\n`);
    process.stdout.write(value.body ?? "");
    if (!value.provided) process.stdout.write("（该分类正文尚未提供）\n");
    if (value.range?.nextStart !== null && value.range?.nextStart !== undefined) process.stdout.write(`\n[下一页 --start ${value.range.nextStart}]\n`);
  }
}
function humanWrite(value: Record<string, unknown>): void {
  const result = value.result as { outcome?: string; code?: string } | undefined;
  process.stdout.write(`${result?.outcome ?? "DONE"} ${result?.code ?? ""} operationId=${value.operationId ?? ""}\n`);
  if (value.readback) process.stdout.write(`${JSON.stringify(value.readback)}\n`);
  for (const warning of (value.warnings as string[] | undefined) ?? []) process.stderr.write(`提示：${warning}\n`);
}

async function guideCommand(opts: Record<string, OptionValue>): Promise<number> {
  const context = await contextFor(opts, { needOrg: false });
  const guide = await context.client.guide();
  rememberSchemaDigest(context);
  const payload = { ...guide, ...(context.client.warnings.length ? { warnings: context.client.warnings } : {}) };
  emit(context.json, payload, () => humanGuide(guide));
  return 0;
}

async function showCommand(opts: Record<string, OptionValue>, taskId: string): Promise<number> {
  const context = await contextFor(opts, { needOrg: true });
  const value = await context.client.show(taskId);
  const payload = { ...value, warnings: [...value.warnings, ...context.client.warnings] };
  emit(context.json, payload, () => humanShow(payload));
  return 0;
}

async function stepShowCommand(opts: Record<string, OptionValue>, stepId: string): Promise<number> {
  const category = option(opts, "category");
  if (category !== undefined && !["input", "process", "output"].includes(category)) {
    throw new XinzhiXiezuoError("ARGUMENT_ERROR", "--category 必须是 input、process 或 output。");
  }
  const start = option(opts, "start") ?? option(opts, "cursor");
  const length = option(opts, "length") ?? option(opts, "limit");
  const number = (value: string | undefined, name: string): number | undefined => {
    if (value === undefined) return undefined;
    if (!/^(?:0|[1-9][0-9]{0,9})$/u.test(value)) throw new XinzhiXiezuoError("ARGUMENT_ERROR", `${name} 必须是非负整数。`);
    return Number(value);
  };
  const context = await contextFor(opts, { needOrg: true });
  const value = await context.client.stepShow(stepId, {
    ...(category ? { category: category as "input" | "process" | "output" } : {}),
    ...(option(opts, "revision") ? { revision: option(opts, "revision") } : {}),
    ...(number(start, "--start") !== undefined ? { start: number(start, "--start") } : {}),
    ...(number(length, "--length") !== undefined ? { length: number(length, "--length") } : {}),
  });
  emit(context.json, value, () => humanStepRead(value));
  return 0;
}

async function stepWriteCommand(opts: Record<string, OptionValue>, action: string, stepId: string): Promise<number> {
  let text: string | undefined;
  let status: string | undefined;
  let content: Partial<Record<"input" | "process" | "output", string>> | undefined;
  if (action === "content") {
    content = {};
    let stdin: string | undefined;
    for (const category of ["input", "process", "output"] as const) {
      const path = option(opts, `${category}-file`);
      if (path === undefined) continue;
      if (path === "-") {
        if (stdin === undefined) stdin = readInput("-");
        content[category] = stdin;
      } else content[category] = readInput(path);
    }
    if (!Object.keys(content).length) throw new XinzhiXiezuoError("CONTENT_REQUIRED", "至少需要一个正文分类：--input-file、--process-file 或 --output-file（- 表示 stdin）。");
  } else {
    if (action === "status" && !option(opts, "status")) {
      throw new XinzhiXiezuoError("STATUS_REQUIRED", "缺少 --status；可传当前可用状态码或状态语义（如 running/completed/cancelled）。");
    }
    text = textFromOptions(opts);
    status = option(opts, "status");
  }
  const context = await contextFor(opts, { needOrg: true });
  let value: Record<string, unknown>;
  if (action === "start") value = { ...(await context.client.stepStart(stepId, text as string)) };
  else if (action === "progress") value = { ...(await context.client.stepProgress(stepId, { text: text as string, ...(status ? { status } : {}) })) };
  else if (action === "complete") value = { ...(await context.client.stepComplete(stepId, text as string)) };
  else if (action === "skip") value = { ...(await context.client.stepSkip(stepId, text as string)) };
  else if (action === "status") value = { ...(await context.client.stepStatus(stepId, { status: status as string, text: text as string })) };
  else if (action === "content") value = { ...(await context.client.stepContent(stepId, content!, {
    syncPin: flag(opts, "sync-pin"), ...(option(opts, "task") ? { taskId: option(opts, "task") } : {}),
  })) };
  else throw new XinzhiXiezuoError("UNKNOWN_COMMAND", `未知的 step 子命令：${action}`);
  value.warnings = [...((value.warnings as string[] | undefined) ?? []), ...context.client.warnings];
  rememberSchemaDigest(context);
  emit(context.json, value, () => humanWrite(value));
  return 0;
}

async function commandCommand(opts: Record<string, OptionValue>, argument: string | undefined, json: boolean): Promise<number> {
  const file = option(opts, "file") ?? argument;
  const inline = option(opts, "body");
  if (!file && inline === undefined) throw new XinzhiXiezuoError("ARGUMENT_ERROR", "请提供命令文件：xinzhi-cli xiezuo command --file <path|->。");
  let envelope: Record<string, unknown>;
  try { envelope = JSON.parse(file ? readInput(file) : inline as string) as Record<string, unknown>; }
  catch (error) { throw new XinzhiXiezuoError("INVALID_COMMAND_INPUT", "命令文件不是有效 JSON。", { cause: error }); }
  if (!envelope || typeof envelope !== "object" || Array.isArray(envelope)) throw new XinzhiXiezuoError("INVALID_COMMAND_INPUT", "命令必须是 JSON 对象。");
  if (typeof envelope.schemaVersion !== "string") envelope.schemaVersion = "collaboration-command-v1";
  // organizationId belongs to MCP tool arguments, not the HTTP command envelope;
  // the HTTP route binds organization by header and rejects unknown keys.
  delete envelope.organizationId;
  if (typeof envelope.operationId !== "string") Object.assign(envelope, newOperationIdentity());
  if (typeof envelope.idempotencyKey !== "string") envelope.idempotencyKey = envelope.operationId;
  const operationId = String(envelope.operationId);
  const context = await contextFor(opts, { needOrg: true });
  try {
    const result = await context.client.command(envelope);
    rememberSchemaDigest(context);
    const payload = { ...result, warnings: context.client.warnings };
    emit(json, payload, () => humanWrite({ ...payload }));
    return 0;
  } catch (error) {
    if (error instanceof XinzhiXiezuoError) {
      throw new XinzhiXiezuoError(error.code,
        `${error.message}${error.code === "NETWORK_UNKNOWN" ? ` 写入结果未知，请用原 operationId 查询：xinzhi-cli xiezuo operation ${operationId}` : ""}`,
        { status: error.status, details: error.details, requestId: error.requestId, operationId: error.operationId ?? (error.code === "NETWORK_UNKNOWN" ? operationId : undefined), cause: error });
    }
    throw error;
  }
}

function previewTree(flat: { placementId: string; parentPlacementId: string | null; name: string; isNew?: boolean; changed?: boolean }[]) {
  const nodes = new Map(flat.map(item => [item.placementId, { ...item, children: [] as unknown[] }]));
  const roots: unknown[] = [];
  for (const node of nodes.values()) {
    if (node.parentPlacementId && nodes.has(node.parentPlacementId)) nodes.get(node.parentPlacementId)!.children.push(node);
    else roots.push(node);
  }
  return roots;
}
function previewDraft(draft: Record<string, unknown>) {
  const steps = Array.isArray(draft.steps) ? draft.steps as Record<string, unknown>[] : [];
  return previewTree(steps.map(step => ({ placementId: String(step.placementId), parentPlacementId: step.parentPlacementId as string | null,
    name: String(step.name ?? step.placementId), isNew: true })));
}
function previewPatch(workflow: { steps: Record<string, unknown>[] }, input: Record<string, unknown>) {
  const removed = new Set<string>(Array.isArray(input.removePlacementIds) ? input.removePlacementIds.map(String) : []);
  const updates = new Map<string, Record<string, unknown>>((Array.isArray(input.updateSteps) ? input.updateSteps as Record<string, unknown>[] : [])
    .map(update => [String(update.placementId), update]));
  const flat: { placementId: string; parentPlacementId: string | null; name: string; isNew?: boolean; changed?: boolean }[] =
    workflow.steps.filter(step => !removed.has(String(step.placementId))).map(step => {
    const update = updates.get(String(step.placementId));
    const content = step.content as Record<string, unknown> | undefined;
    return { placementId: String(step.placementId),
      parentPlacementId: update && Object.hasOwn(update, "parentPlacementId")
        ? update.parentPlacementId as string | null : step.parentPlacementId as string | null,
      name: String(update?.name ?? content?.currentName ?? content?.name ?? step.placementId),
      ...(update ? { changed: true } : {}) };
  });
  for (const added of Array.isArray(input.addSteps) ? input.addSteps as Record<string, unknown>[] : []) {
    flat.push({ placementId: String(added.placementId), parentPlacementId: added.parentPlacementId as string | null,
      name: String(added.name ?? added.placementId), isNew: true });
  }
  return previewTree(flat);
}
function humanWorkflow(value: { result?: { outcome?: string; code?: string }; workflow?: { revision?: string; version?: number } }): void {
  process.stdout.write(`${value.result?.outcome ?? "DONE"} ${value.result?.code ?? ""} workflow ${value.workflow?.revision ?? ""} version ${value.workflow?.version ?? ""}\n`);
  for (const warning of (value as { warnings?: string[] }).warnings ?? []) process.stderr.write(`提示：${warning}\n`);
}

async function workflowCommand(opts: Record<string, OptionValue>, rest: string[], json: boolean): Promise<number> {
  const action = rest[0];
  if (action !== "create" && action !== "patch") {
    throw new XinzhiXiezuoError("ARGUMENT_ERROR", "用法：xinzhi-cli xiezuo workflow create|patch --file <path|-> [--task <taskId>] [--dry-run] [--json]");
  }
  const file = option(opts, "file") ?? rest[1];
  if (!file) throw new XinzhiXiezuoError("ARGUMENT_ERROR", `workflow ${action} 需要 --file <path|->。`);
  let raw: unknown;
  try { raw = JSON.parse(readInput(file)); }
  catch (error) { throw new XinzhiXiezuoError("INVALID_WORKFLOW_INPUT", `工作流文件不是有效 JSON：${file}`, { cause: error }); }
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) throw new XinzhiXiezuoError("INVALID_WORKFLOW_INPUT", "工作流文件必须是 JSON 对象。");
  const body = raw as Record<string, unknown>;
  const context = await contextFor(opts, { needOrg: true });
  if (action === "create") {
    let draft = body;
    let note = option(opts, "note") ?? "";
    if (!("schemaVersion" in body) && body.draft && typeof body.draft === "object") {
      draft = body.draft as Record<string, unknown>;
      note = typeof body.note === "string" ? body.note : note;
    }
    if (flag(opts, "dry-run")) {
      emit(json, { dryRun: true, action: "workflow/publish-draft",
        command: { schemaVersion: "collaboration-command-v1", kind: "workflow",
          input: { action: "publish-draft", draft, note } }, preview: previewDraft(draft) }, () => process.stdout.write("dry-run：未发送创建命令。\n"));
      return 0;
    }
    const value = await context.client.createWorkflow(draft, note);
    rememberSchemaDigest(context);
    const payload = { ...value, warnings: context.client.warnings };
    emit(json, payload, () => humanWorkflow(payload));
    return 0;
  }
  const taskId = option(opts, "task") ?? (typeof body.taskId === "string" ? body.taskId : typeof body.target === "string" ? body.target : undefined);
  if (!taskId) throw new XinzhiXiezuoError("ARGUMENT_ERROR", "workflow patch 需要在文件里带 taskId/target，或在命令加 --task <taskId>。");
  if (flag(opts, "dry-run")) {
    const prepared = await context.client.prepareWorkflowPatch(taskId, body);
    emit(json, { dryRun: true, action: "workflow/patch", target: taskId,
      command: { schemaVersion: "collaboration-command-v1", kind: "workflow",
        target: taskId, expected: prepared.expected, input: prepared.input },
      workflowRevision: prepared.workflow.revision, preview: previewPatch(prepared.workflow as unknown as { steps: Record<string, unknown>[] }, prepared.input) },
      () => process.stdout.write("dry-run：未发送 patch 命令。\n"));
    return 0;
  }
  const value = await context.client.patchWorkflow(taskId, body);
  rememberSchemaDigest(context);
  const payload = { ...value, warnings: context.client.warnings };
  emit(json, payload, () => humanWorkflow(payload));
  return 0;
}

async function xiezuoCommand(parsed: ParsedArgs): Promise<number> {
  const opts = parsed.opts; const json = flag(opts, "json");
  const [group, ...rest] = parsed.positionals.slice(1);
  if (!group || group === "help" || flag(opts, "help")) { printXiezuoHelp(); return 0; }
  switch (group) {
    case "guide": return guideCommand(opts);
    case "show": return showCommand(opts, requirePosition(rest, 0, "任务 objectId"));
    case "step": {
      const [action, stepId] = rest;
      if (!action || action === "help") { printXiezuoHelp(); return 0; }
      if (action === "show") return stepShowCommand(opts, requirePosition(rest, 1, "步骤 objectId"));
      if (["start", "progress", "content", "complete", "skip", "status"].includes(action)) return stepWriteCommand(opts, action, requirePosition(rest, 1, "步骤 objectId"));
      throw new XinzhiXiezuoError("UNKNOWN_COMMAND", `未知的 step 子命令：${action}`);
    }
    case "workflow": return workflowCommand(opts, rest, json);
    case "schema": return schemaCommand(opts, json);
    case "organizations": {
      const context = await contextFor(opts, { needOrg: false });
      const value = await context.client.organizations();
      emit(json, value, () => process.stdout.write(`${value.items.map(item => `${item.name}  ${item.id}`).join("\n")}\n`));
      return 0;
    }
    case "operation": {
      const context = await contextFor(opts, { needOrg: true });
      const value = await context.client.operation(requirePosition(rest, 0, "operationId"));
      emit(json, value);
      return 0;
    }
    case "command": return commandCommand(opts, rest[0], json);
    default: throw new XinzhiXiezuoError("UNKNOWN_COMMAND", `未知的 xiezuo 子命令：${group}`);
  }
}

async function logoutCommand(opts: Record<string, OptionValue>, json: boolean): Promise<number> {
  const config = loadConfig();
  const apiBase = baseConfig(opts, config);
  const existed = removeCredential(apiBase);
  emit(json, { loggedOut: existed, apiBase }, () => process.stdout.write(existed ? "已删除本机登录凭据。\n" : "本机没有该环境的登录凭据。\n"));
  return 0;
}

async function configCommand(opts: Record<string, OptionValue>, json: boolean): Promise<number> {
  const config = loadConfig();
  const apiBase = (() => { try { return baseConfig(opts, config); } catch { return config.apiBase ?? null; } })();
  const credential = apiBase ? loadCredential(apiBase) : undefined;
  const agent = configuredAgent(config);
  const payload = { configDir: configDir(), apiBase,
    organizationId: option(opts, "org") ?? config.organizationId ?? null, clientId: config.clientId ?? DEFAULT_CLIENT_ID,
    agentBadgeId: agent.badgeId ?? null, agentDisplayName: agent.displayName ?? null,
    hasCredential: Boolean(credential), credentialExpiresAt: credential?.expiresAt ? new Date(credential.expiresAt).toISOString() : null };
  emit(json, payload, () => process.stdout.write(`${JSON.stringify(payload, null, 2)}\n`));
  return 0;
}

function printHelp(): void {
  process.stdout.write(`xinzhi-cli ${packageVersion()} — 心织协作命令行

用法：
  xinzhi-cli login [--api-base <url>] [--org <id>] [--client-id <id>] [--scope <s>] [--redirect-port <port>] [--no-browser] [--agent-badge-id <id>] [--agent-display-name <name>]
  xinzhi-cli logout [--api-base <url>]
  xinzhi-cli doctor [--source platform|github-release|npm] [--skill-file <path>] [--json]
  xinzhi-cli check [--source platform|github-release|npm] [--json]
  xinzhi-cli upgrade [--source platform|github-release|npm] [--yes] [--dry-run]
  xinzhi-cli upgrade --skill --skill-file <SKILL.md> [--yes]
  xinzhi-cli xiezuo guide
  xinzhi-cli xiezuo show <task>
  xinzhi-cli xiezuo step show <step> [--category input|process|output] [--revision <rev>] [--start <byte>] [--length <bytes>]
  xinzhi-cli xiezuo step start <step> (--text <text> | --text-file <path|->)
  xinzhi-cli xiezuo step progress <step> (--text ...|--text-file ...) [--status <code-or-semantic>]
  xinzhi-cli xiezuo step content <step> [--input-file <path|->] [--process-file ...] [--output-file ...] [--sync-pin] [--task <taskId>]
  xinzhi-cli xiezuo step complete <step> (--text ...|--text-file ...)
  xinzhi-cli xiezuo step skip <step> (--text ...|--text-file ...)
  xinzhi-cli xiezuo step status <step> --status <code-or-semantic> (--text ...|--text-file ...)
  xinzhi-cli xiezuo workflow create --file <draft.json|-> [--dry-run]
  xinzhi-cli xiezuo workflow patch --file <patch.json|-> --task <taskId> [--dry-run]
  xinzhi-cli xiezuo command --file <command.json|->   # 含 task-brief 的 KEEP / UPDATE 复核
  xinzhi-cli xiezuo operation <operationId>
  xinzhi-cli xiezuo command --file <command.json|->
  xinzhi-cli xiezuo schema [--accept]
  xinzhi-cli xiezuo organizations

所有命令都支持 --json；--api-base 默认读取本地登录配置 / XINZHI_API_BASE，--org 默认读取配置 / XINZHI_ORG_ID。
登录凭据仅保存在本机配置目录（默认 ~/.config/xinzhi-cli，可用 XINZHI_CLI_HOME 或 XDG_CONFIG_HOME 调整）。
Agent 身份（仅展示/统计）：login 的 --agent-badge-id / --agent-display-name 写入本机默认，环境变量 XINZHI_AGENT_BADGE_ID / XINZHI_AGENT_DISPLAY_NAME 覆盖本次进程；每次请求自动带 x-wxt-agent-* 请求头。
版本：xinzhi-cli 与 xinzhi Skill 各有独立 SemVer；doctor 先读 24h 本地缓存（--refresh 强制刷新，--offline 不联网），
check 手动检查并可指定 --source；来源不可达/超时/5xx 只显示旧缓存或 unknown，不阻塞。npm 只读官方 registry。
upgrade 会先展示来源与 SHA-256 并需确认（--yes 可免交互），下载校验后才写入；git 源码安装不自动覆盖。
平台级重要决策与记录概念：要人选择 → decision-request（由 Agent 创建，不要在进展里干等）；Agent 问题 → issue；提交成果 → attempt；人验收 → acceptance（PASS 必须逐项确认该 attempt 的全部成果）；补充意见 → intervention。不要替人写决定或验收，也不使用旧的「参与/更新/提交/确认」四组协作动作分组。
`);
}
function printXiezuoHelp(): void {
  process.stdout.write(`用法：xinzhi-cli xiezuo <guide|show|step|schema|organizations|operation|command> [参数]

先读 guide（平台 writebackGuide），再读 show（任务状态全景）；需要正文时用 step show 按分类读取。
写回：step start / progress / content / complete / skip / status。所有写命令均带 expected revision，并在写后读回。
任务简报：写入回执带 taskBriefReview.taskObjectIds 时，先读最新 brief 与可读证据；有变化就 task-brief UPDATE（≤160 字、单行，写最终结果/状态），不默认 KEEP；无旧文字不得 KEEP，先 UPDATE 写首条；简报不是证据。
结构：workflow create 复用 publish-draft；workflow patch 一次提交新增/换父/改名改正文/提示/增删连线/移出（--dry-run 只读预览）。
step content --sync-pin 用一条 patch 同时落定正文与 pin；不带 --sync-pin 时仍分开写并如实提示 pin 落后。
平台级重要决策与记录概念：要人选择 → decision-request（由 Agent 创建，不要在进展里干等）；Agent 问题 → issue；提交成果 → attempt；人验收 → acceptance（PASS 必须逐项确认该 attempt 的全部成果）；补充意见 → intervention。不要替人写决定或验收，也不使用旧的「参与/更新/提交/确认」四组协作动作分组。
`);
}

async function main(argv: string[]): Promise<number> {
  let parsed: ParsedArgs;
  try { parsed = parseArgs(argv); } catch (error) { return failure(error, argv.includes("--json")); }
  const json = flag(parsed.opts, "json");
  try {
    if (flag(parsed.opts, "version") || parsed.positionals[0] === "version") { process.stdout.write(`${versionText()}\n`); return 0; }
    if (flag(parsed.opts, "help") || parsed.positionals.length === 0) { printHelp(); return 0; }
    const [command] = parsed.positionals;
    if (command !== "doctor" && command !== "check" && command !== "upgrade") printCachedVersionHints(parsed.opts);
    if (command === "login") return await loginCommand(parsed.opts, json);
    if (command === "logout") return await logoutCommand(parsed.opts, json);
    if (command === "config") return await configCommand(parsed.opts, json);
    if (command === "doctor") return await doctorCommand(parsed.opts, json);
    if (command === "check") return await checkCommand(parsed.opts, json);
    if (command === "upgrade") return await upgradeCommand(parsed.opts, json);
    if (command === "xiezuo") return await xiezuoCommand(parsed);
    if (command === "help") { printHelp(); return 0; }
    throw new XinzhiXiezuoError("UNKNOWN_COMMAND", `未知命令：${command}。运行 xinzhi-cli --help 查看用法。`);
  } catch (error) {
    const hints = await versionErrorGuidance(error, parsed.opts).catch(() => undefined);
    return failure(error, json, hints);
  }
}

process.exitCode = await main(process.argv.slice(2));

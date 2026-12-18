import { existsSync, mkdirSync, readFileSync, writeFileSync, chmodSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { configDir, loadConfig } from "./config.js";
import { cliVersion, compareSemver, bundledSkillVersion, isVersionBelow, isVersionOlderThan, type XinzhiProduct } from "./version.js";

type FetchLike = typeof fetch;

export type ExplicitVersionSource = "platform" | "github-release" | "npm";
export type InstallSource = ExplicitVersionSource | "git" | "unknown";

export const RELEASE_MANIFEST_SCHEMA = "xinzhi-release-manifest-v1";
export const VERSION_CACHE_SCHEMA = "xinzhi-version-cache-v1";
export const VERSION_CHECK_SCHEMA = "xinzhi-version-check-v1";
export const ARTIFACT_FINGERPRINT_SCHEMA = "xinzhi-artifact-fingerprint-v1";
export const VERSION_CACHE_TTL_MS = 24 * 60 * 60 * 1000;
export const OFFICIAL_NPM_REGISTRY = "https://registry.npmjs.org";
export const CLI_NPM_PACKAGE = "@weixintech/xinzhi-cli";
export const SKILL_NPM_PACKAGE = "@weixintech/xinzhi-skill";
export const GITHUB_REPOSITORY_ENV = "XINZHI_GITHUB_REPOSITORY";
export const RELEASE_MANIFEST_ASSET_NAMES = ["xinzhi-release-manifest.json", "release-manifest.json"] as const;

export interface ReleaseFileRecord {
  name: string;
  url: string;
  sha256: string | null;
  size: number | null;
  /** npm's `dist.integrity` (usually sha512-...), kept so npm packages stay verifiable. */
  integrity?: string | null;
}

export interface ReleaseRecord {
  product: XinzhiProduct;
  latest: string;
  minimumCompatible: string | null;
  files: ReleaseFileRecord[];
  npmPackage?: string;
}

export interface ReleaseManifest {
  schemaVersion: typeof RELEASE_MANIFEST_SCHEMA;
  source: ExplicitVersionSource;
  releases: Record<XinzhiProduct, ReleaseRecord>;
}

export interface VersionCacheEntry {
  source: ExplicitVersionSource;
  package: "xinzhi-cli" | "xinzhi-skill";
  checkedAt: string;
  latest: string;
  minimumCompatible: string | null;
  files: ReleaseFileRecord[];
  apiBase?: string;
  npmPackage?: string;
}

export interface VersionCacheFile {
  schemaVersion: typeof VERSION_CACHE_SCHEMA;
  entries: Record<string, VersionCacheEntry>;
}

/** A fingerprint of the artifact that was installed (or first observed) for a version. */
export interface ArtifactFingerprint {
  version: string;
  sha256: string;
  source: ExplicitVersionSource;
  fileName?: string;
  recordedAt: string;
}

export interface ArtifactFingerprintFile {
  schemaVersion: typeof ARTIFACT_FINGERPRINT_SCHEMA;
  products: Partial<Record<XinzhiProduct, ArtifactFingerprint>>;
}

export interface ProductVersionStatus {
  product: XinzhiProduct;
  current: string;
  latest: string | null;
  minimumCompatible: string | null;
  state: "current" | "update-available" | "upgrade-required" | "unknown";
  updateAvailable: boolean;
  incompatible: boolean;
  /** Same version, different artifact sha256 than the recorded install fingerprint. */
  artifactChanged: boolean;
  installedArtifact: ArtifactFingerprint | null;
  latestSha256: string | null;
  files: ReleaseFileRecord[];
  checkedAt: string | null;
  stale: boolean;
}

export interface VersionFailure {
  source: ExplicitVersionSource;
  code: string;
  message: string;
}

export interface VersionCheckReport {
  schemaVersion: typeof VERSION_CHECK_SCHEMA;
  generatedAt: string;
  source: ExplicitVersionSource;
  requestedSources: ExplicitVersionSource[];
  authoritative: boolean;
  ok: boolean;
  usedCache: boolean;
  stale: boolean;
  checkedAt: string | null;
  networkAttempted: boolean;
  failures: VersionFailure[];
  products: Record<XinzhiProduct, ProductVersionStatus>;
  installSource: InstallSource;
  update: { cli: string; skill: string };
  warnings: string[];
}

export interface VersionCheckOptions {
  source?: ExplicitVersionSource;
  /** Explicit fallback order; never inferred or enabled implicitly. */
  fallbackSources?: ExplicitVersionSource[];
  apiBase?: string;
  accessToken?: string;
  cliCurrent?: string;
  skillCurrent?: string;
  fetch?: FetchLike;
  now?: number;
  timeoutMs?: number;
  /** Manual check / update: ignore the 24h cache and fetch again. */
  force?: boolean;
  /** Offline mode: only look at the local cache; never touch the network. */
  cacheOnly?: boolean;
  githubRepository?: string;
}

export class VersionSourceError extends Error {
  constructor(readonly code: string, message: string) {
    super(message);
    this.name = "VersionSourceError";
  }
}

export function versionCachePath(): string {
  return join(configDir(), "version-cache.json");
}

export function artifactFingerprintPath(): string {
  return join(configDir(), "artifact-fingerprints.json");
}

/** Never throws: a corrupt fingerprint file must not block ordinary commands. */
export function loadArtifactFingerprints(): ArtifactFingerprintFile {
  const empty: ArtifactFingerprintFile = { schemaVersion: ARTIFACT_FINGERPRINT_SCHEMA, products: {} };
  try {
    const raw = JSON.parse(readFileSync(artifactFingerprintPath(), "utf8")) as Partial<ArtifactFingerprintFile>;
    if (!raw || typeof raw !== "object" || !raw.products || typeof raw.products !== "object") return empty;
    for (const product of ["cli", "skill"] as const) {
      const item = raw.products[product];
      if (item && typeof item.version === "string" && typeof item.sha256 === "string"
        && typeof item.source === "string" && typeof item.recordedAt === "string") {
        empty.products[product] = { ...item, sha256: item.sha256.toLowerCase() };
      }
    }
    return empty;
  } catch {
    return empty;
  }
}

export function recordArtifactFingerprint(product: XinzhiProduct,
  input: Omit<ArtifactFingerprint, "recordedAt"> & { recordedAt?: string }): void {
  try {
    const file = loadArtifactFingerprints();
    const next: ArtifactFingerprint = { ...input, sha256: input.sha256.toLowerCase(),
      recordedAt: input.recordedAt ?? new Date().toISOString() };
    const existing = file.products[product];
    if (existing && existing.version === next.version && existing.sha256 === next.sha256
      && existing.source === next.source && existing.fileName === next.fileName) return;
    file.products[product] = next;
    const path = artifactFingerprintPath();
    mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
    writeFileSync(path, `${JSON.stringify(file, null, 2)}\n`, { mode: 0o600 });
    try { chmodSync(path, 0o600); } catch { /* best effort */ }
  } catch {
    /* fingerprint writes are best effort; never block the caller */
  }
}

/** The release file that represents a product's installable artifact. */
export function releaseArtifactFile(product: XinzhiProduct, files: ReleaseFileRecord[]): ReleaseFileRecord | undefined {
  const named = product === "cli"
    ? files.find(file => /\.tgz$/iu.test(file.name))
    : files.find(file => /(^|\/)xinzhi-SKILL\.md$/u.test(file.name));
  return named ?? files[0];
}

function cacheKey(source: ExplicitVersionSource, product: XinzhiProduct, apiBase: string): string {
  return `${source}|${product}|${apiBase}`;
}

function emptyCache(): VersionCacheFile {
  return { schemaVersion: VERSION_CACHE_SCHEMA, entries: {} };
}

function validEntry(value: unknown): value is VersionCacheEntry {
  if (!value || typeof value !== "object") return false;
  const entry = value as Partial<VersionCacheEntry>;
  return typeof entry.source === "string" && typeof entry.package === "string"
    && typeof entry.checkedAt === "string" && typeof entry.latest === "string"
    && Array.isArray(entry.files);
}

/** Never throws: a corrupt or unreadable cache must not block ordinary commands. */
export function loadVersionCache(): VersionCacheFile {
  try {
    const raw = JSON.parse(readFileSync(versionCachePath(), "utf8")) as Partial<VersionCacheFile>;
    if (!raw || typeof raw !== "object" || !raw.entries || typeof raw.entries !== "object") return emptyCache();
    const entries: Record<string, VersionCacheEntry> = {};
    for (const [key, value] of Object.entries(raw.entries)) if (validEntry(value)) entries[key] = value;
    return { schemaVersion: VERSION_CACHE_SCHEMA, entries };
  } catch {
    return emptyCache();
  }
}

function saveVersionCache(cache: VersionCacheFile): void {
  try {
    const file = versionCachePath();
    mkdirSync(dirname(file), { recursive: true, mode: 0o700 });
    writeFileSync(file, `${JSON.stringify(cache, null, 2)}\n`, { mode: 0o600 });
    try { chmodSync(file, 0o600); } catch { /* best effort */ }
  } catch {
    /* cache writes are best effort; never block the caller */
  }
}

export function readCachedRelease(source: ExplicitVersionSource, product: XinzhiProduct, apiBase: string, now = Date.now()):
  { release: ReleaseRecord; checkedAt: string; ageMs: number; stale: boolean } | undefined {
  const entry = loadVersionCache().entries[cacheKey(source, product, apiBase)];
  if (!entry) return undefined;
  const checked = Date.parse(entry.checkedAt);
  if (!Number.isFinite(checked)) return undefined;
  const ageMs = Math.max(0, now - checked);
  return {
    release: { product, latest: entry.latest, minimumCompatible: entry.minimumCompatible ?? null, files: entry.files ?? [],
      ...(entry.npmPackage ? { npmPackage: entry.npmPackage } : {}) },
    checkedAt: entry.checkedAt, ageMs, stale: ageMs >= VERSION_CACHE_TTL_MS,
  };
}

export function storeManifestInCache(manifest: ReleaseManifest, checkedAt: string, apiBase = ""): void {
  const cache = loadVersionCache();
  for (const product of ["cli", "skill"] as const) {
    const release = manifest.releases[product];
    if (!release) continue;
    cache.entries[cacheKey(manifest.source, product, apiBase)] = {
      source: manifest.source,
      package: product === "cli" ? "xinzhi-cli" : "xinzhi-skill",
      checkedAt,
      latest: release.latest,
      minimumCompatible: release.minimumCompatible,
      files: release.files,
      ...(apiBase ? { apiBase } : {}),
      ...(release.npmPackage ? { npmPackage: release.npmPackage } : {}),
    };
  }
  saveVersionCache(cache);
}

function errorText(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function classifyFetchError(error: unknown): VersionSourceError {
  if (error instanceof VersionSourceError) return error;
  const name = error instanceof Error ? error.name : "";
  if (name === "AbortError" || name === "TimeoutError") return new VersionSourceError("TIMEOUT", "来源请求超时，已跳过（不影响正常使用）");
  return new VersionSourceError("UNREACHABLE", `来源不可达：${errorText(error)}`);
}

async function fetchJson(url: string, init: RequestInit, fetchImpl: FetchLike, timeoutMs: number): Promise<unknown> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetchImpl(url, { ...init, signal: controller.signal });
    if (!response.ok) throw new VersionSourceError(`HTTP_${response.status}`, `来源返回 HTTP ${response.status}`);
    const text = await response.text();
    try { return JSON.parse(text); } catch { throw new VersionSourceError("INVALID_RESPONSE", "来源响应不是有效 JSON"); }
  } catch (error) {
    throw classifyFetchError(error);
  } finally {
    clearTimeout(timer);
  }
}

/** Resolve a platform static-file URL against the deployment base that hosts the API path. */
function platformFileUrl(value: string, apiBase: string): string {
  try {
    const api = new URL(apiBase);
    const segments = api.pathname.replace(/\/+$/u, "").split("/").filter(Boolean);
    for (const suffix of ["v1", "collaboration", "api"]) {
      if (segments.at(-1) === suffix) segments.pop();
    }
    const base = `${api.origin}${segments.length ? `/${segments.join("/")}` : ""}/`;
    return new URL(value.replace(/^\/+/u, ""), base).toString();
  } catch { return value; }
}

function mapLocalToolsCapabilities(local: unknown, apiBase: string): ReleaseManifest | undefined {
  if (!local || typeof local !== "object") return undefined;
  const raw = local as { releases?: Record<string, unknown>; source?: string };
  if (!raw.releases) return undefined;
  const map = (product: XinzhiProduct): ReleaseRecord | undefined => {
    const item = raw.releases?.[product] as
      { latest?: unknown; version?: unknown; minimumCompatible?: unknown; files?: unknown; npmPackage?: unknown } | undefined;
    if (!item || typeof item !== "object") return undefined;
    const latest = typeof item.latest === "string" ? item.latest : typeof item.version === "string" ? item.version : undefined;
    if (!latest) return undefined;
    const files = Array.isArray(item.files) ? item.files.flatMap(entry => {
      if (!entry || typeof entry !== "object") return [];
      const file = entry as { name?: unknown; url?: unknown; sha256?: unknown; size?: unknown; integrity?: unknown };
      if (typeof file.name !== "string" || typeof file.url !== "string") return [];
      return [{ name: file.name, url: platformFileUrl(file.url, apiBase),
        sha256: typeof file.sha256 === "string" ? file.sha256 : null,
        size: typeof file.size === "number" ? file.size : null,
        ...(typeof file.integrity === "string" ? { integrity: file.integrity } : {}) }] satisfies ReleaseFileRecord[];
    }) : [];
    return { product, latest, minimumCompatible: typeof item.minimumCompatible === "string" ? item.minimumCompatible : null, files,
      ...(typeof item.npmPackage === "string" ? { npmPackage: item.npmPackage } : {}) };
  };
  const cli = map("cli"), skill = map("skill");
  if (!cli || !skill) return undefined;
  return { schemaVersion: RELEASE_MANIFEST_SCHEMA, source: "platform", releases: { cli, skill } };
}

export async function fetchPlatformManifest(options: { apiBase: string; accessToken?: string; fetch?: FetchLike; timeoutMs?: number }): Promise<ReleaseManifest> {
  const apiBase = options.apiBase.replace(/\/+$/u, "");
  if (!apiBase) throw new VersionSourceError("API_BASE_REQUIRED", "缺少 API 基址，无法读取当前部署平台清单");
  const headers: Record<string, string> = { accept: "application/json" };
  if (options.accessToken) headers.authorization = `Bearer ${options.accessToken}`;
  const body = await fetchJson(`${apiBase}/capabilities`, { headers }, options.fetch ?? fetch, options.timeoutMs ?? 4000);
  const manifest = mapLocalToolsCapabilities((body as { localTools?: unknown })?.localTools, apiBase);
  if (!manifest) throw new VersionSourceError("PLATFORM_MANIFEST_UNAVAILABLE", "当前平台 capabilities 没有 localTools 版本清单");
  return manifest;
}

function npmTarballName(url: string, fallback: string): string {
  try { return decodeURIComponent(new URL(url).pathname.split("/").pop() || fallback); } catch { return fallback; }
}

async function fetchNpmProduct(packageName: string, product: XinzhiProduct, fetchImpl: FetchLike, timeoutMs: number): Promise<ReleaseRecord> {
  const url = `${OFFICIAL_NPM_REGISTRY}/${encodeURIComponent(packageName)}`;
  const body = await fetchJson(url, { headers: { accept: "application/json" } }, fetchImpl, timeoutMs);
  const packument = body as { "dist-tags"?: { latest?: string }; versions?: Record<string, unknown> };
  const latest = packument["dist-tags"]?.latest;
  if (!latest) throw new VersionSourceError("NPM_VERSION_MISSING", `${packageName} 在官方 npm registry 没有 latest 版本`);
  const version = (packument.versions?.[latest] ?? {}) as { dist?: { tarball?: string; integrity?: string; shasum?: string };
    xinzhi?: { minimumCompatible?: string; sha256?: string; size?: number } };
  const dist = version.dist ?? {};
  if (!dist.tarball) throw new VersionSourceError("NPM_TARBALL_MISSING", `${packageName}@${latest} 没有 dist.tarball`);
  const custom = version.xinzhi ?? {};
  const files: ReleaseFileRecord[] = [{
    name: npmTarballName(dist.tarball, `${packageName.replace("@", "").replace("/", "-")}-${latest}.tgz`),
    url: dist.tarball,
    sha256: typeof custom.sha256 === "string" ? custom.sha256 : null,
    size: typeof custom.size === "number" ? custom.size : null,
    ...(typeof dist.integrity === "string" ? { integrity: dist.integrity } : {}),
  }];
  return { product, latest, minimumCompatible: typeof custom.minimumCompatible === "string" ? custom.minimumCompatible : null,
    files, npmPackage: packageName };
}

/** npm source always reads the official registry; downstream mirrors are never treated as authoritative. */
export async function fetchNpmManifest(options: { fetch?: FetchLike; timeoutMs?: number } = {}): Promise<ReleaseManifest> {
  const fetchImpl = options.fetch ?? fetch;
  const timeoutMs = options.timeoutMs ?? 5000;
  const [cli, skill] = await Promise.all([
    fetchNpmProduct(CLI_NPM_PACKAGE, "cli", fetchImpl, timeoutMs),
    fetchNpmProduct(SKILL_NPM_PACKAGE, "skill", fetchImpl, timeoutMs),
  ]);
  return { schemaVersion: RELEASE_MANIFEST_SCHEMA, source: "npm", releases: { cli, skill } };
}

function githubAssetSha256(asset: { digest?: unknown }): string | null {
  if (typeof asset.digest !== "string") return null;
  const match = /^sha256:([a-f0-9]{64})$/iu.exec(asset.digest);
  return match?.[1] ?? null;
}

/** GitHub Releases source. The repository must be configured explicitly; no repository is guessed. */
export async function fetchGithubReleaseManifest(options: { repository?: string; fetch?: FetchLike; timeoutMs?: number } = {}): Promise<ReleaseManifest> {
  const repository = options.repository?.trim() || process.env[GITHUB_REPOSITORY_ENV]?.trim() || "";
  if (!/^[^/\s]+\/[^/\s]+$/u.test(repository)) {
    throw new VersionSourceError("GITHUB_REPOSITORY_NOT_CONFIGURED",
      `未配置 GitHub 仓库：请传 --repository owner/repo 或设置 ${GITHUB_REPOSITORY_ENV}；未发起 GitHub 请求`);
  }
  const fetchImpl = options.fetch ?? fetch;
  const timeoutMs = options.timeoutMs ?? 5000;
  const release = await fetchJson(`https://api.github.com/repos/${repository}/releases/latest`, {
    headers: { accept: "application/vnd.github+json", "user-agent": "xinzhi-cli" },
  }, fetchImpl, timeoutMs) as { tag_name?: string; name?: string; assets?: Array<{ name?: string; browser_download_url?: string; size?: number; digest?: string }> };
  const assets = Array.isArray(release.assets) ? release.assets : [];
  const latest = (release.tag_name ?? release.name ?? "").replace(/^v/u, "");
  if (!latest) throw new VersionSourceError("GITHUB_RELEASE_INVALID", "GitHub Release 缺少 tag_name");
  const assetUrl = (name: string) => assets.find(asset => asset.name === name)?.browser_download_url;

  // Prefer the same unified manifest asset when it exists (it carries minimumCompatible).
  const manifestName = RELEASE_MANIFEST_ASSET_NAMES.find(name => assetUrl(name));
  if (manifestName) {
    const manifestUrl = assetUrl(manifestName)!;
    const manifestBody = await fetchJson(manifestUrl, { headers: { accept: "application/json" } }, fetchImpl, timeoutMs) as Partial<ReleaseManifest>;
    if (manifestBody?.releases?.cli && manifestBody.releases?.skill) {
      return { schemaVersion: RELEASE_MANIFEST_SCHEMA, source: "github-release", releases: {
        cli: { ...manifestBody.releases.cli, product: "cli" },
        skill: { ...manifestBody.releases.skill, product: "skill" },
      } };
    }
  }

  const pick = (product: XinzhiProduct): ReleaseRecord => {
    const matched = assets.filter(asset => typeof asset.name === "string" && typeof asset.browser_download_url === "string"
      && (product === "cli" ? /^xinzhi-cli-.*\.tgz$/u.test(asset.name) : /^xinzhi-SKILL\.md$/u.test(asset.name)));
    return {
      product, latest, minimumCompatible: null,
      files: matched.map(asset => ({ name: asset.name!, url: asset.browser_download_url!,
        sha256: githubAssetSha256(asset), size: typeof asset.size === "number" ? asset.size : null })),
    };
  };
  return { schemaVersion: RELEASE_MANIFEST_SCHEMA, source: "github-release", releases: { cli: pick("cli"), skill: pick("skill") } };
}

export function detectInstallSource(): InstallSource {
  const env = process.env.XINZHI_INSTALL_SOURCE?.trim();
  if (env === "platform" || env === "github-release" || env === "npm" || env === "git" || env === "unknown") return env;
  try {
    const saved = loadConfig().installSource;
    if (saved === "platform" || saved === "github-release" || saved === "npm" || saved === "git" || saved === "unknown") return saved;
  } catch { /* config is optional for detection */ }
  if (isGitCheckoutInstall()) return "git";
  return "unknown";
}

/** A local git checkout (development tree) is developer-managed; updaters must never overwrite it. */
export function isGitCheckoutInstall(): boolean {
  try {
    let directory = fileURLToPath(new URL("..", import.meta.url));
    for (let depth = 0; depth < 5; depth += 1) {
      if (existsSync(join(directory, ".git")) || existsSync(join(directory, "pnpm-workspace.yaml")) || existsSync(join(directory, "nx.json"))) return true;
      const parent = dirname(directory);
      if (parent === directory) break;
      directory = parent;
    }
  } catch { /* ignore */ }
  return false;
}

function evaluateProduct(product: XinzhiProduct, current: string, release: ReleaseRecord | undefined,
  checkedAt: string | null, stale: boolean, warnings: string[], source: ExplicitVersionSource | undefined,
  fingerprint: ArtifactFingerprint | undefined): ProductVersionStatus {
  const base = { product, current, latest: null as string | null, minimumCompatible: null as string | null,
    state: "unknown" as ProductVersionStatus["state"], updateAvailable: false, incompatible: false,
    artifactChanged: false, installedArtifact: fingerprint ?? null, latestSha256: null as string | null,
    files: [] as ReleaseFileRecord[], checkedAt, stale };
  if (!release) return base;
  if (compareSemver(current, release.latest) === null) warnings.push(`${product} 当前版本 ${current} 不是合法 SemVer；无法自动比较`);
  const belowMinimum = isVersionBelow(current, release.minimumCompatible);
  const belowLatest = isVersionOlderThan(current, release.latest);
  const latestSha256 = releaseArtifactFile(product, release.files ?? [])?.sha256?.trim().toLowerCase() ?? null;
  const artifactChanged = Boolean(fingerprint && latestSha256 && fingerprint.version === current
    && release.latest === current && fingerprint.sha256.toLowerCase() !== latestSha256);
  if (artifactChanged) {
    warnings.push(`${product === "cli" ? "xinzhi-cli" : "xinzhi Skill"} ${current} 同版本制品已变：`
      + `上次记录 SHA-256 ${fingerprint!.sha256}（来源 ${fingerprint!.source}），当前来源 ${source} 为 ${latestSha256}。`
      + "同一版本应只对应一个制品；请发布方升版本，确认后可用 xinzhi-cli upgrade 重新安装。");
  }
  return { ...base, latest: release.latest, minimumCompatible: release.minimumCompatible, files: release.files,
    latestSha256, artifactChanged,
    updateAvailable: (belowLatest || artifactChanged) && !belowMinimum, incompatible: belowMinimum,
    state: belowMinimum ? "upgrade-required" : (belowLatest || artifactChanged) ? "update-available" : "current" };
}

function cachedManifestFor(source: ExplicitVersionSource, apiBase: string, now: number, allowStale: boolean): { manifest: ReleaseManifest; checkedAt: string; stale: boolean } | undefined {
  const cli = readCachedRelease(source, "cli", apiBase, now);
  const skill = readCachedRelease(source, "skill", apiBase, now);
  if (!cli || !skill) return undefined;
  if (!allowStale && (cli.stale || skill.stale)) return undefined;
  return { manifest: { schemaVersion: RELEASE_MANIFEST_SCHEMA, source, releases: { cli: cli.release, skill: skill.release } },
    checkedAt: cli.checkedAt, stale: cli.stale || skill.stale };
}

export async function checkVersions(options: VersionCheckOptions = {}): Promise<VersionCheckReport> {
  const now = options.now ?? Date.now();
  const generatedAt = new Date(now).toISOString();
  const apiBase = options.apiBase?.replace(/\/+$/u, "") ?? "";
  const requestedSources: ExplicitVersionSource[] = options.source
    ? [options.source]
    : (options.fallbackSources?.length ? [...options.fallbackSources] : ["platform"]);
  const sources = requestedSources.length ? requestedSources : ["platform" as const];
  const failures: VersionFailure[] = [];
  const warnings: string[] = [];
  const installSource = detectInstallSource();
  if (installSource === "git") warnings.push("当前是源码/git 安装：更新器不会自动覆盖，请自行 git pull、构建并重新安装。");
  if (installSource === "unknown") warnings.push("无法识别安装来源（installSource=unknown）；未做猜测，更新时请显式指定 --source。");
  if (sources.includes("npm")) warnings.push("npm 来源只读官方 registry（registry.npmjs.org）；国内镜像同步可能滞后，不把镜像缓存当作旧版或最新。");

  let chosen: { manifest: ReleaseManifest; checkedAt: string; stale: boolean; usedCache: boolean } | undefined;
  let networkAttempted = false;
  const timeoutMs = options.timeoutMs ?? 4000;
  const fetchImpl = options.fetch ?? fetch;

  for (const source of sources) {
    let fromCache: { manifest: ReleaseManifest; checkedAt: string; stale: boolean } | undefined;
    if (!options.force) {
      const fresh = cachedManifestFor(source, apiBase, now, false);
      if (fresh) fromCache = { ...fresh };
      else if (options.cacheOnly) {
        const stale = cachedManifestFor(source, apiBase, now, true);
        if (stale) fromCache = stale;
      }
    } else if (options.cacheOnly) {
      const stale = cachedManifestFor(source, apiBase, now, true);
      if (stale) fromCache = stale;
    }
    if (fromCache) {
      chosen = { ...fromCache, usedCache: true };
      break;
    }
    if (options.cacheOnly) {
      failures.push({ source, code: "CACHE_MISSING", message: "没有可用的本地缓存（offline，未联网）" });
      continue;
    }
    networkAttempted = true;
    try {
      const manifest = source === "platform"
        ? await fetchPlatformManifest({ apiBase, accessToken: options.accessToken, fetch: fetchImpl, timeoutMs })
        : source === "npm"
          ? await fetchNpmManifest({ fetch: fetchImpl, timeoutMs })
          : await fetchGithubReleaseManifest({ repository: options.githubRepository, fetch: fetchImpl, timeoutMs });
      const checkedAt = new Date(now).toISOString();
      storeManifestInCache(manifest, checkedAt, apiBase);
      chosen = { manifest, checkedAt, stale: false, usedCache: false };
      break;
    } catch (error) {
      const failure = classifyFetchError(error);
      failures.push({ source, code: failure.code, message: failure.message });
      // Source unreachable: fall back to a stale cache for display only, never to a "needs update" claim.
      const stale = cachedManifestFor(source, apiBase, now, true);
      if (stale) {
        chosen = { ...stale, usedCache: true };
        warnings.push(`${source} 来源暂不可达（${failure.code}），以下使用旧缓存显示；网络失败不等同于需要更新。`);
        break;
      }
    }
  }

  const cliCurrent = options.cliCurrent ?? cliVersion();
  const skillCurrent = options.skillCurrent ?? process.env.XINZHI_SKILL_VERSION?.trim() ?? bundledSkillVersion();
  const fingerprints = loadArtifactFingerprints().products;
  const chosenSource = chosen?.manifest.source;
  const products = {
    cli: evaluateProduct("cli", cliCurrent, chosen?.manifest.releases.cli, chosen?.checkedAt ?? null, chosen?.stale ?? false,
      warnings, chosenSource, fingerprints.cli),
    skill: evaluateProduct("skill", skillCurrent, chosen?.manifest.releases.skill, chosen?.checkedAt ?? null, chosen?.stale ?? false,
      warnings, chosenSource, fingerprints.skill),
  };
  // Record the installed-artifact baseline once it is confirmed by a fresh source.
  // Never overwrite a differing fingerprint: that difference is the warning evidence.
  if (chosen && !chosen.stale) {
    for (const product of ["cli", "skill"] as const) {
      const status = products[product];
      const sha256 = status.latestSha256;
      if (!sha256 || status.current !== status.latest || status.artifactChanged) continue;
      const existing = status.installedArtifact;
      if (existing && existing.version === status.current && existing.sha256 === sha256) continue;
      const artifact = releaseArtifactFile(product, status.files);
      recordArtifactFingerprint(product, { version: status.current, sha256, source: chosen.manifest.source,
        ...(artifact?.name ? { fileName: artifact.name } : {}), recordedAt: generatedAt });
    }
  }
  const authoritative = Boolean(chosen) && chosen!.manifest.source === "platform" && failures.length === 0;
  if (!authoritative && chosen && failures.length > 0) {
    warnings.push("前序来源失败后得到的结果仅供参考；不据非平台来源宣布需要更新或兼容门槛。");
  }
  return {
    schemaVersion: VERSION_CHECK_SCHEMA,
    generatedAt,
    source: chosen?.manifest.source ?? (sources[0] as ExplicitVersionSource),
    requestedSources: sources,
    authoritative,
    ok: Boolean(chosen),
    usedCache: chosen?.usedCache ?? false,
    stale: chosen?.stale ?? false,
    checkedAt: chosen?.checkedAt ?? null,
    networkAttempted,
    failures,
    products,
    installSource,
    update: { cli: "xinzhi-cli upgrade", skill: "xinzhi-cli upgrade --skill --skill-file <当前 SKILL.md 路径>" },
    warnings,
  };
}

/** Local-only hint from the 24h cache (no network). Used before an ordinary command runs. */
export function cachedVersionWarnings(options: { apiBase?: string; cliCurrent?: string; skillCurrent?: string; now?: number } = {}): string[] {
  const now = options.now ?? Date.now();
  const apiBase = options.apiBase?.replace(/\/+$/u, "") ?? "";
  const cache = loadVersionCache();
  const fingerprints = loadArtifactFingerprints().products;
  const warnings: string[] = [];
  const find = (product: XinzhiProduct) => Object.values(cache.entries).find(entry =>
    entry.source === "platform" && entry.package === (product === "cli" ? "xinzhi-cli" : "xinzhi-skill")
    && (entry.apiBase ?? "") === apiBase);
  const cliEntry = find("cli");
  if (cliEntry && Date.parse(cliEntry.checkedAt) + VERSION_CACHE_TTL_MS > now) {
    const current = options.cliCurrent ?? cliVersion();
    if (isVersionBelow(current, cliEntry.minimumCompatible ?? undefined)) {
      warnings.push(`xinzhi-cli ${current} 低于最低兼容版本 ${cliEntry.minimumCompatible}；不兼容写入会被服务端阻止。请运行 xinzhi-cli upgrade。`);
    } else if (isVersionOlderThan(current, cliEntry.latest)) {
      warnings.push(`xinzhi-cli 有新版本 ${cliEntry.latest}（当前 ${current}，仍兼容）；可运行 xinzhi-cli upgrade。`);
    } else {
      const latestSha256 = releaseArtifactFile("cli", cliEntry.files)?.sha256?.toLowerCase() ?? null;
      const fingerprint = fingerprints.cli;
      if (current === cliEntry.latest && latestSha256 && fingerprint?.version === current
        && fingerprint.sha256 !== latestSha256) {
        warnings.push(`xinzhi-cli ${current} 同版本制品已变（上次记录 ${fingerprint.sha256}，当前来源 ${latestSha256}）；可运行 xinzhi-cli upgrade 重新安装。`);
      }
    }
  }
  const skillEntry = find("skill");
  if (skillEntry && Date.parse(skillEntry.checkedAt) + VERSION_CACHE_TTL_MS > now) {
    const current = options.skillCurrent ?? bundledSkillVersion();
    if (isVersionBelow(current, skillEntry.minimumCompatible ?? undefined)) {
      warnings.push(`xinzhi Skill ${current} 低于最低兼容版本 ${skillEntry.minimumCompatible}；请运行 xinzhi-cli upgrade --skill --skill-file <当前 SKILL.md 路径>。`);
    } else if (isVersionOlderThan(current, skillEntry.latest)) {
      warnings.push(`xinzhi Skill 有新版本 ${skillEntry.latest}（当前 ${current}）；可运行 xinzhi-cli upgrade --skill --skill-file <当前 SKILL.md 路径>。`);
    } else {
      const latestSha256 = releaseArtifactFile("skill", skillEntry.files)?.sha256?.toLowerCase() ?? null;
      const fingerprint = fingerprints.skill;
      if (current === skillEntry.latest && latestSha256 && fingerprint?.version === current
        && fingerprint.sha256 !== latestSha256) {
        warnings.push(`xinzhi Skill ${current} 同版本制品已变（上次记录 ${fingerprint.sha256}，当前来源 ${latestSha256}）；可运行 xinzhi-cli upgrade --skill 重新安装。`);
      }
    }
  }
  return warnings;
}

export { cliVersion, bundledSkillVersion };

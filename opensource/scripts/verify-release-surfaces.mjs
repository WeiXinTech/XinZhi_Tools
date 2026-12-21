#!/usr/bin/env node
// Release four-surface hash verification (site / capabilities / GitHub asset / manifest).
//
//   node opensource/scripts/verify-release-surfaces.mjs \
//     --api-base https://release.example.test/aigongzuotai/api/collaboration/v1 \
//     --repository WeiXinTech/XinZhi_Tools --tag v0.1.3 \
//     [--site-base https://release.example.test/aigongzuotai] \
//     [--manifest <release-manifest.json>] \
//     [--github-api-base https://api.github.com] [--json] [--out <report.json>] [--record]
//
// 1. capabilities is the expectation (localTools.releases[product].files[].sha256).
// 2. site is the actual downloadable bytes at the capability file URL.
// 3. GitHub asset is the actual downloaded GitHub Release asset bytes.
// 4. manifest is the release-manifest.json (local --manifest, else the GitHub asset).
//
// Every surface must agree for every file. Read-only unless --record is passed
// after a fully green check (then the verified fingerprint is added to
// opensource/scripts/released-artifacts.json).
import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import {
  describeHashConflicts, readReleasedArtifacts, recordPublishedArtifacts, sameVersionHashConflicts,
} from "./release-guard.mjs";

const ROOT = fileURLToPath(new URL("../..", import.meta.url));
const PRODUCTS = ["cli", "skill"];
const MANIFEST_ASSET_NAMES = ["release-manifest.json", "xinzhi-release-manifest.json"];

function usage() {
  return `用法：node opensource/scripts/verify-release-surfaces.mjs --api-base <协作 API 基址> --repository <owner/repo> [--tag v<version>] [选项]

  --api-base <url>       协作 API 基址（.../api/collaboration/v1），读取 /capabilities
  --repository <o/r>     GitHub 仓库（owner/repo）
  --tag <vX.Y.Z>         GitHub Release tag；默认 v<capabilities.localTools.releases.cli.latest>
  --site-base <url>      部署站点根路径（默认从 api-base 推导，如 https://host/aigongzuotai）
  --manifest <path>      release-manifest.json 本地路径；省略则取 GitHub Release 的 manifest 附件
  --github-api-base <u>  GitHub API 基址（默认 https://api.github.com）
  --token-env <name>     GitHub token 的环境变量名（默认 GITHUB_TOKEN；可选，不打印）
  --access-token-env <n> 平台 capabilities 的 Bearer token 环境变量名（默认 XINZHI_ACCESS_TOKEN；可选，不打印）
  --timeout-ms <n>       单次请求超时（默认 15000）
  --json / --out <path>  机器可读输出；--out 会写 JSON 报告
  --record               四面完全一致时把指纹记入 released-artifacts.json
  --help                 显示本说明`;
}

function parseArgs(argv) {
  const options = {};
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    if (!arg.startsWith("--")) throw new Error(`无法识别的参数：${arg}`);
    const body = arg.slice(2);
    const equals = body.indexOf("=");
    const name = equals >= 0 ? body.slice(0, equals) : body;
    if (name === "json" || name === "record" || name === "help") { options[name] = true; continue; }
    if (equals >= 0) { options[name] = body.slice(equals + 1); continue; }
    const value = argv[index + 1];
    if (value === undefined) throw new Error(`--${name} 需要一个参数`);
    options[name] = value;
    index += 1;
  }
  return options;
}

function sha256Hex(bytes) {
  return createHash("sha256").update(bytes).digest("hex");
}

async function fetchBytes(url, headers, timeoutMs) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetch(url, { headers, signal: controller.signal, redirect: "follow" });
    if (!response.ok) throw new Error(`HTTP ${response.status}（${url}）`);
    return Buffer.from(await response.arrayBuffer());
  } finally {
    clearTimeout(timer);
  }
}

async function fetchJson(url, headers, timeoutMs) {
  const bytes = await fetchBytes(url, { accept: "application/json", ...headers }, timeoutMs);
  try { return JSON.parse(bytes.toString("utf8")); }
  catch { throw new Error(`响应不是有效 JSON：${url}`); }
}

/** Root the relative static download URLs live under (strip the API path suffix). */
function deploymentRoot(apiBase) {
  const url = new URL(apiBase);
  const segments = url.pathname.replace(/\/+$/u, "").split("/").filter(Boolean);
  for (const suffix of ["v1", "collaboration", "api"]) if (segments.at(-1) === suffix) segments.pop();
  return `${url.origin}${segments.length ? `/${segments.join("/")}` : ""}/`;
}

function siteUrlFor(fileUrl, siteBase) {
  if (/^https?:\/\//iu.test(fileUrl)) return fileUrl;
  return new URL(String(fileUrl).replace(/^\/+/u, ""), siteBase.endsWith("/") ? siteBase : `${siteBase}/`).toString();
}

function normalizeVersion(tag) {
  return String(tag).replace(/^v/u, "");
}

async function verify(options) {
  const timeoutMs = Number(options["timeout-ms"] ?? 15000);
  if (!Number.isFinite(timeoutMs) || timeoutMs <= 0) throw new Error("--timeout-ms 必须是正整数");
  const apiBase = options["api-base"];
  const repository = options.repository;
  if (!apiBase) throw new Error("缺少 --api-base（协作 API 基址，例如 .../api/collaboration/v1）");
  if (!repository || !/^[^/\s]+\/[^/\s]+$/u.test(repository)) throw new Error("缺少 --repository <owner/repo>");
  const githubApiBase = (options["github-api-base"] ?? "https://api.github.com").replace(/\/+$/u, "");
  const siteBase = options["site-base"] ?? deploymentRoot(apiBase);
  const errors = [];
  const githubHeaders = {};
  const token = process.env[options["token-env"] ?? "GITHUB_TOKEN"];
  if (token) githubHeaders.authorization = `Bearer ${token}`;
  const platformHeaders = {};
  const accessToken = process.env[options["access-token-env"] ?? "XINZHI_ACCESS_TOKEN"];
  if (accessToken) platformHeaders.authorization = `Bearer ${accessToken}`;

  const capabilities = await fetchJson(`${apiBase.replace(/\/+$/u, "")}/capabilities`, platformHeaders, timeoutMs);
  const localTools = capabilities?.localTools;
  if (!localTools?.releases?.cli || !localTools?.releases?.skill) {
    throw new Error("capabilities 没有 localTools.releases.cli / skill，无法核对");
  }
  const version = options.tag ? normalizeVersion(options.tag) : String(localTools.releases.cli.latest ?? "");
  const tag = options.tag ?? `v${version}`;
  for (const product of PRODUCTS) {
    const latest = localTools.releases[product]?.latest;
    if (latest !== version) errors.push(`capabilities ${product}.latest=${latest} 与版本 ${version} 不一致`);
  }

  const release = await fetchJson(`${githubApiBase}/repos/${repository}/releases/tags/${encodeURIComponent(tag)}`,
    githubHeaders, timeoutMs);
  const assets = Array.isArray(release.assets) ? release.assets : [];

  let manifest;
  let manifestLabel;
  if (options.manifest) {
    manifest = JSON.parse(readFileSync(resolve(options.manifest), "utf8"));
    manifestLabel = relative(ROOT, resolve(options.manifest)) || options.manifest;
  } else {
    const manifestAsset = MANIFEST_ASSET_NAMES.map((name) => assets.find((asset) => asset.name === name)).find(Boolean);
    if (!manifestAsset?.browser_download_url) {
      throw new Error(`GitHub Release ${tag} 没有 release-manifest.json 附件；可用 --manifest <本地路径> 指定`);
    }
    manifest = await fetchJson(manifestAsset.browser_download_url, githubHeaders, timeoutMs);
    manifestLabel = `github-release:${manifestAsset.name}`;
  }
  if (manifest?.version !== version) errors.push(`manifest.version=${manifest?.version ?? "缺失"} 与版本 ${version} 不一致`);

  const files = [];
  for (const product of PRODUCTS) {
    const record = localTools.releases[product];
    for (const file of Array.isArray(record.files) ? record.files : []) {
      const expectedSha = String(file.sha256 ?? "").toLowerCase() || null;
      const entry = { product, name: file.name, url: file.url, sha256: expectedSha, size: file.size ?? null,
        surfaces: {}, ok: true };

      if (!expectedSha) { errors.push(`${file.name}: capabilities 没有 sha256`); entry.ok = false; }
      const checkSurface = (label, sha, size) => {
        entry.surfaces[label] = { sha256: sha ?? null, size: size ?? null };
        if (!sha) { errors.push(`${file.name}: ${label} 没有可核对的 sha256`); entry.ok = false; return; }
        if (expectedSha && sha.toLowerCase() !== expectedSha) {
          errors.push(`${file.name}: ${label} sha256=${sha} 与 capabilities ${expectedSha} 不一致`); entry.ok = false;
        }
        if (file.size !== null && file.size !== undefined && size !== null && size !== undefined && size !== file.size) {
          errors.push(`${file.name}: ${label} size=${size} 与 capabilities ${file.size} 不一致`); entry.ok = false;
        }
      };

      checkSurface("capabilities", expectedSha, file.size ?? null);

      const url = siteUrlFor(file.url, siteBase);
      const siteBytes = await fetchBytes(url, {}, timeoutMs);
      checkSurface("site", sha256Hex(siteBytes), siteBytes.byteLength);
      entry.surfaces.site.url = url;

      const asset = assets.find((candidate) => candidate.name === file.name);
      if (asset?.browser_download_url) {
        const githubBytes = await fetchBytes(asset.browser_download_url, githubHeaders, timeoutMs);
        checkSurface("github-asset", sha256Hex(githubBytes), githubBytes.byteLength);
        entry.surfaces["github-asset"].url = asset.browser_download_url;
        if (asset.digest) entry.surfaces["github-asset"].digest = asset.digest;
      } else {
        errors.push(`${file.name}: GitHub Release ${tag} 没有同名附件`);
        entry.ok = false;
      }

      const manifestFile = (Array.isArray(manifest.files) ? manifest.files : []).find((item) => item.name === file.name);
      checkSurface("manifest", manifestFile?.sha256?.toLowerCase() ?? null, manifestFile?.size ?? null);

      files.push(entry);
    }
  }
  if (files.length === 0) errors.push("capabilities 的 localTools files 为空，无可核对制品");

  // The recorded ledger is the release-side half of the same-version guard:
  // four agreeing surfaces still must not silently replace a published version.
  try {
    const conflicts = sameVersionHashConflicts(readReleasedArtifacts(ROOT), version,
      files.map((file) => ({ name: file.name, sha256: file.sha256 })));
    for (const message of describeHashConflicts(version, conflicts)) errors.push(`已发布指纹账本：${message}`);
  } catch (error) {
    errors.push(`读取已发布指纹账本失败：${error instanceof Error ? error.message : String(error)}`);
  }

  const ok = errors.length === 0;
  const report = { schemaVersion: "xinzhi-release-surfaces-v1", ok, version, tag, repository, apiBase, siteBase,
    manifest: manifestLabel, checkedAt: new Date().toISOString(), files, errors };
  if (ok && options.record) {
    recordPublishedArtifacts(ROOT, { version, channel: "site+github-release",
      files: files.map((file) => ({ name: file.name, sha256: file.sha256, size: file.size ?? undefined })) });
    report.recorded = true;
  }
  return report;
}

function printReport(report, options) {
  if (options.out) {
    mkdirSync(dirname(resolve(options.out)), { recursive: true });
    writeFileSync(resolve(options.out), `${JSON.stringify(report, null, 2)}\n`);
  }
  if (options.json) {
    process.stdout.write(`${JSON.stringify(report, null, 2)}\n`);
    return;
  }
  console.log(`发布四面同哈希核验：${report.version}（tag ${report.tag}）`);
  console.log(`capabilities: ${report.apiBase}`);
  console.log(`site: ${report.siteBase}`);
  console.log(`GitHub: ${report.repository} · manifest: ${report.manifest}`);
  for (const file of report.files) {
    console.log(`\n${file.ok ? "PASS" : "FAIL"}  ${file.name}  ${file.sha256 ?? "（缺少 sha256）"}`);
    for (const surface of ["capabilities", "site", "github-asset", "manifest"]) {
      const value = file.surfaces[surface];
      const same = value?.sha256 && file.sha256 && value.sha256.toLowerCase() === file.sha256.toLowerCase();
      console.log(`  ${same ? "✔" : "✘"} ${surface.padEnd(13)} ${value?.sha256 ?? "（缺失）"}${value?.size !== undefined && value?.size !== null ? `  ${value.size} bytes` : ""}`);
    }
  }
  for (const error of report.errors) console.error(`FAIL：${error}`);
  console.log(report.ok
    ? `\n结果：${report.files.length} 个文件 × 四面同哈希，一致。${report.recorded ? "已写入 released-artifacts.json。" : ""}`
    : `\n结果：未通过（${report.errors.length} 项不一致）。未写入账本。`);
}

async function main() {
  let options;
  try { options = parseArgs(process.argv.slice(2)); }
  catch (error) { console.error(`错误：${error.message}\n${usage()}`); process.exitCode = 2; return; }
  if (options.help) { console.log(usage()); return; }
  try {
    const report = await verify(options);
    printReport(report, options);
    process.exitCode = report.ok ? 0 : 1;
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    if (options.json) process.stdout.write(`${JSON.stringify({ ok: false, errors: [message] }, null, 2)}\n`);
    else console.error(`错误：${message}`);
    process.exitCode = 1;
  }
}

if (process.argv[1] && fileURLToPath(import.meta.url) === resolve(process.argv[1])) await main();

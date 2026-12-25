#!/usr/bin/env node
// Collects the SAME release artifacts that the connection page serves, verifies
// that all three web apps carry byte-identical copies and that they match the
// generated contract hashes, then writes a SHA256 manifest and a small
// build manifest into an output directory.
//
// This script never publishes anything and never creates a GitHub Release.
// S10 updates the site download first; S12 uses the same hashes for the
// GitHub Release assets and the npm tarballs.
//
// Usage:
//   node opensource/scripts/build-release-artifacts.mjs [--out-dir <dir>]
// Default output directory: .tmp/open-source-release/
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { copyFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { isAbsolute, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { describeHashConflicts, readReleasedArtifacts, sameVersionHashConflicts } from "./release-guard.mjs";

const ROOT = fileURLToPath(new URL("../..", import.meta.url));
const config = JSON.parse(readFileSync(join(ROOT, "opensource/open-source-config.json"), "utf8"));
const version = config.publicPackages.cli.version;
const apps = ["web", "intelligent-space-web", "platform-account-web"];
const problems = [];

function locateAigRoot() {
  const explicit = argument("--aig-root") ?? process.env.XINZHI_AIG_ROOT;
  if (explicit) return resolve(explicit);
  const candidate = resolve(ROOT, "..");
  return existsSync(join(candidate, "packages/contracts/src/collaboration-local-tools-files.ts")) ? candidate : null;
}
const AIG_ROOT = locateAigRoot();
if (!AIG_ROOT) {
  console.error("FAIL：不能定位 AIGongZuoTai 根目录；请在 AIGongZuoTai 的 xinzhi-tools 子模块内运行，或传 --aig-root <dir> / XINZHI_AIG_ROOT。");
  process.exit(2);
}

function must(condition, message) {
  if (!condition) problems.push(message);
}

function argument(name) {
  const index = process.argv.indexOf(name);
  if (index < 0) return undefined;
  const value = process.argv[index + 1];
  if (!value || value.startsWith("--")) {
    console.error(`${name} 需要一个参数`);
    process.exit(2);
  }
  return value;
}

function gitOutput(args) {
  try {
    return execFileSync("git", args, { cwd: ROOT, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim();
  } catch {
    return null;
  }
}

function repositoryUrl(value) {
  if (!value) return null;
  let text = String(value).trim().replace(/^git\+/u, "");
  const scpGithub = /^git@github\.com:(.+)$/u.exec(text);
  if (scpGithub) text = `https://github.com/${scpGithub[1]}`;
  try {
    const url = new URL(text);
    url.username = "";
    url.password = "";
    url.pathname = url.pathname.replace(/\/+$/u, "").replace(/\.git$/u, "");
    return url.toString().replace(/\/+$/u, "");
  } catch {
    return text.replace(/\/+$/u, "").replace(/\.git$/u, "");
  }
}

const cliPackage = JSON.parse(readFileSync(join(ROOT, config.publicPackages.cli.directory, "package.json"), "utf8"));
const skillPackage = JSON.parse(readFileSync(join(ROOT, config.publicPackages.skill.directory, "package.json"), "utf8"));
const skillEntry = readFileSync(join(ROOT, config.publicPackages.skill.directory, "SKILL.md"), "utf8");
const skillVersion = /^version:\s*(\S+)$/mu.exec(skillEntry.split("---")[1] ?? "")?.[1];
must(cliPackage.version === version, `CLI package.json version ${cliPackage.version} != config ${version}`);
must(skillPackage.version === version, `Skill package.json version ${skillPackage.version} != config ${version}`);
must(skillVersion === version, `Skill SKILL.md frontmatter version ${skillVersion} != config ${version}`);

const contractFile = join(AIG_ROOT, "packages/contracts/src/collaboration-local-tools-files.ts");
const contract = readFileSync(contractFile, "utf8");
const versionContract = readFileSync(join(AIG_ROOT, "packages/contracts/src/collaboration-local-tools.ts"), "utf8");
must(versionContract.includes(`XINZHI_CLI_VERSION = "${version}"`), "contract XINZHI_CLI_VERSION 与包版本不一致");
must(versionContract.includes(`XINZHI_SKILL_VERSION = "${version}"`), "contract XINZHI_SKILL_VERSION 与 Skill 版本不一致");

const fileName = `xinzhi-cli-${version}.tgz`;
const files = [];
for (const name of [fileName, "xinzhi-SKILL.md"]) {
  const copies = apps.map((app) => join(AIG_ROOT, "apps", app, "public/collaboration/local-tools", name));
  for (const copy of copies) must(existsSync(copy), `缺少静态下载文件：${relative(AIG_ROOT, copy)}`);
  if (copies.some((copy) => !existsSync(copy))) continue;
  const bytes = readFileSync(copies[0]);
  for (let index = 1; index < copies.length; index += 1) {
    must(bytes.equals(readFileSync(copies[index])), `${name}: apps/${apps[index]} 与 apps/web 的副本不一致`);
  }
  const sha256 = createHash("sha256").update(bytes).digest("hex");
  must(contract.includes(`sha256: "${sha256}"`), `${name}: 实际 SHA-256 ${sha256} 不在 collaboration-local-tools-files.ts 中`);
  must(contract.includes(`size: ${bytes.byteLength}`), `${name}: 实际 size ${bytes.byteLength} 不在 collaboration-local-tools-files.ts 中`);
  must(contract.includes(`name: "${name}"`), `${name}: contract 中没有该文件名`);
  files.push({ name, bytes, sha256, size: bytes.byteLength, source: copies[0] });
}

if (existsSync(join(AIG_ROOT, "xinzhi-tools/packages/xinzhi-cli/SKILL.md"))) {
  const cliSkill = readFileSync(join(AIG_ROOT, "xinzhi-tools/packages/xinzhi-cli/SKILL.md"));
  const appSkill = files.find((file) => file.name === "xinzhi-SKILL.md");
  if (appSkill) must(cliSkill.equals(appSkill.bytes), "xinzhi-tools/packages/xinzhi-cli/SKILL.md 与站点 xinzhi-SKILL.md 不一致");
}

// BUG-02 release-side guard: a version maps to exactly one set of artifact bytes.
// If a previously published fingerprint for this version exists and differs, fail
// and ask for a version bump instead of re-releasing the same version.
const candidateFiles = files.map((file) => ({ name: file.name, sha256: file.sha256, size: file.size }));
for (const message of describeHashConflicts(version,
  sameVersionHashConflicts(readReleasedArtifacts(ROOT), version, candidateFiles))) {
  problems.push(message);
}

const sourceCommit = argument("--source-commit") ?? gitOutput(["rev-parse", "HEAD"]);
const sourceRepository = repositoryUrl(argument("--source-repository") ?? gitOutput(["remote", "get-url", "origin"]));
const publicRepository = repositoryUrl(argument("--public-repository") ?? config.publication?.githubRepositoryUrl ?? null);
const sourceIsPublic = Boolean(sourceRepository && publicRepository
  && sourceRepository.toLowerCase() === publicRepository.toLowerCase());
const publicCommit = argument("--public-commit") ?? (sourceIsPublic ? sourceCommit : undefined);
must(Boolean(sourceCommit), "缺少 sourceCommit：请在 git checkout 中构建，或传 --source-commit <CNB 提交>");
must(Boolean(sourceRepository), "缺少 sourceRepository：请传 --source-repository <CNB 仓库地址>");
must(Boolean(publicCommit), "缺少可公开查询的 gitHead：请传 --public-commit <公开 GitHub 提交 SHA>，或在公开 GitHub 仓库的 checkout 中构建（不要把 CNB 内部提交写进 gitHead）");
if (publicCommit && !/^[0-9a-f]{7,40}$/iu.test(publicCommit)) problems.push("--public-commit 应是 7–40 位十六进制提交 SHA");
function repositorySlug(value) {
  if (!value) return null;
  try { return new URL(value).pathname.replace(/^\/+|\/+$/gu, "").replace(/\.git$/u, "").toLowerCase(); }
  catch { return null; }
}
const canonicalSourceSlug = String(config.publication?.sourceRepositorySlug ?? "weixintech/XinZhi_Tools").toLowerCase();
must(Boolean(sourceRepository) && repositorySlug(sourceRepository) === canonicalSourceSlug,
  `sourceRepository 必须是唯一源码仓 ${canonicalSourceSlug}（不能填 AIGongZuoTai）`);

if (problems.length > 0) {
  console.error("FAIL：发布制品校验失败，未写出任何文件：");
  for (const problem of problems) console.error(`  - ${problem}`);
  process.exit(1);
}

const outIndex = process.argv.indexOf("--out-dir");
const outDir = outIndex >= 0
  ? resolve(process.argv[outIndex + 1] ?? "")
  : join(ROOT, ".tmp/open-source-release");
if (outIndex >= 0 && !process.argv[outIndex + 1]) {
  console.error("--out-dir 需要一个目录参数");
  process.exit(2);
}
mkdirSync(outDir, { recursive: true });
for (const file of files) copyFileSync(file.source, join(outDir, file.name));
const checksumLines = files.map((file) => `${file.sha256}  ${file.name}`).join("\n");
writeFileSync(join(outDir, "SHA256SUMS"), `${checksumLines}\n`);

const manifest = {
  schemaVersion: 1,
  version,
  // gitHead always names a commit in the public repository; the internal CNB
  // facts stay in sourceRepository/sourceCommit (LEGACY-05).
  gitHead: publicCommit ?? null,
  publicRepository: publicRepository ?? null,
  sourceRepository,
  sourceCommit,
  generatedAt: new Date().toISOString(),
  files: files.map((file) => ({ name: file.name, sha256: file.sha256, size: file.size })),
};
writeFileSync(join(outDir, "release-manifest.json"), `${JSON.stringify(manifest, null, 2)}\n`);

console.log(`输出目录：${isAbsolute(outDir) ? outDir : relative(ROOT, outDir)}`);
for (const file of files) console.log(`${file.sha256}  ${file.name}  (${file.size} bytes)`);
console.log(`gitHead=${manifest.gitHead} publicRepository=${manifest.publicRepository ?? "（未登记）"} source=${sourceRepository}@${sourceCommit}`);
console.log("SHA256SUMS 和 release-manifest.json 已写出。可在输出目录运行：shasum -a 256 -c SHA256SUMS");
console.log("提醒：同一批哈希必须用于本站下载、GitHub Release 附件（npm 发布已取消）；本脚本不发布。");

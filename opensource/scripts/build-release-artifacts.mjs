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

const ROOT = fileURLToPath(new URL("../..", import.meta.url));
const config = JSON.parse(readFileSync(join(ROOT, "opensource/open-source-config.json"), "utf8"));
const version = config.publicPackages.cli.version;
const apps = ["web", "intelligent-space-web", "platform-account-web"];
const problems = [];

function must(condition, message) {
  if (!condition) problems.push(message);
}

const cliPackage = JSON.parse(readFileSync(join(ROOT, config.publicPackages.cli.directory, "package.json"), "utf8"));
const skillPackage = JSON.parse(readFileSync(join(ROOT, config.publicPackages.skill.directory, "package.json"), "utf8"));
const skillEntry = readFileSync(join(ROOT, config.publicPackages.skill.directory, "SKILL.md"), "utf8");
const skillVersion = /^version:\s*(\S+)$/mu.exec(skillEntry.split("---")[1] ?? "")?.[1];
must(cliPackage.version === version, `CLI package.json version ${cliPackage.version} != config ${version}`);
must(skillPackage.version === version, `Skill package.json version ${skillPackage.version} != config ${version}`);
must(skillVersion === version, `Skill SKILL.md frontmatter version ${skillVersion} != config ${version}`);

const contractFile = join(ROOT, "packages/contracts/src/collaboration-local-tools-files.ts");
const contract = readFileSync(contractFile, "utf8");
const versionContract = readFileSync(join(ROOT, "packages/contracts/src/collaboration-local-tools.ts"), "utf8");
must(versionContract.includes(`XINZHI_CLI_VERSION = "${version}"`), "contract XINZHI_CLI_VERSION 与包版本不一致");
must(versionContract.includes(`XINZHI_SKILL_VERSION = "${version}"`), "contract XINZHI_SKILL_VERSION 与 Skill 版本不一致");

const fileName = `xinzhi-cli-${version}.tgz`;
const files = [];
for (const name of [fileName, "xinzhi-SKILL.md"]) {
  const copies = apps.map((app) => join(ROOT, "apps", app, "public/collaboration/local-tools", name));
  for (const copy of copies) must(existsSync(copy), `缺少静态下载文件：${relative(ROOT, copy)}`);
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

if (existsSync(join(ROOT, "packages/xinzhi-xiezuo/SKILL.md"))) {
  const cliSkill = readFileSync(join(ROOT, "packages/xinzhi-xiezuo/SKILL.md"));
  const appSkill = files.find((file) => file.name === "xinzhi-SKILL.md");
  if (appSkill) must(cliSkill.equals(appSkill.bytes), "packages/xinzhi-xiezuo/SKILL.md 与站点 xinzhi-SKILL.md 不一致");
}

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

let gitHead = null;
try {
  gitHead = execFileSync("git", ["rev-parse", "HEAD"], { cwd: ROOT, encoding: "utf8" }).trim();
} catch {
  // Not a git checkout (public repo export): the manifest still records the version and hashes.
}
const manifest = {
  schemaVersion: 1,
  version,
  gitHead,
  generatedAt: new Date().toISOString(),
  files: files.map((file) => ({ name: file.name, sha256: file.sha256, size: file.size })),
};
writeFileSync(join(outDir, "release-manifest.json"), `${JSON.stringify(manifest, null, 2)}\n`);

console.log(`输出目录：${isAbsolute(outDir) ? outDir : relative(ROOT, outDir)}`);
for (const file of files) console.log(`${file.sha256}  ${file.name}  (${file.size} bytes)`);
console.log("SHA256SUMS 和 release-manifest.json 已写出。可在输出目录运行：shasum -a 256 -c SHA256SUMS");
console.log("提醒：同一批哈希必须用于本站下载、GitHub Release 附件和 npm 发布核对；本脚本不发布。");

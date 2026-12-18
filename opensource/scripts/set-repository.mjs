#!/usr/bin/env node
// Records the user-confirmed public GitHub repository URL in both public
// packages and in opensource/open-source-config.json.
//
// The URL is intentionally NOT set before S11: the GitHub organization and
// repository name must be confirmed by the user. Never guess it.
//
// Usage:
//   node opensource/scripts/set-repository.mjs https://github.com/OWNER/REPO
//   node opensource/scripts/set-repository.mjs https://github.com/OWNER/REPO --dry-run
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = fileURLToPath(new URL("../..", import.meta.url));
const CONFIG_PATH = join(ROOT, "opensource/open-source-config.json");
const config = JSON.parse(readFileSync(CONFIG_PATH, "utf8"));

const args = process.argv.slice(2).filter((arg) => arg !== "--dry-run");
const dryRun = process.argv.includes("--dry-run");
const rawUrl = args[0];
if (!rawUrl) {
  console.error("用法：node opensource/scripts/set-repository.mjs https://github.com/OWNER/REPO [--dry-run]");
  process.exit(2);
}

let parsed;
try {
  parsed = new URL(rawUrl);
} catch {
  console.error(`无法解析 URL：${rawUrl}`);
  process.exit(2);
}
if (parsed.protocol !== "https:" || parsed.hostname !== "github.com") {
  console.error("必须是公开的 GitHub 仓库地址：https://github.com/OWNER/REPO（不接受 CNB、GitLab、Enterprise 或自建域名）。");
  process.exit(2);
}
const segments = parsed.pathname.replace(/^\/+|\/+$/gu, "").split("/");
if (segments.length !== 2 || !/^[A-Za-z0-9_.-]+$/u.test(segments[0]) || !/^[A-Za-z0-9_.-]+$/u.test(segments[1])) {
  console.error("URL 必须只包含 owner/repo，例如 https://github.com/your-org/xinzhi-opentools（不要带 /tree、/blob 等路径）。");
  process.exit(2);
}
const owner = segments[0];
const repo = segments[1].replace(/\.git$/u, "");
const canonical = `https://github.com/${owner}/${repo}`;
const gitUrl = `git+${canonical}.git`;

const changes = [];
for (const [key, spec] of Object.entries(config.publicPackages)) {
  const path = join(ROOT, spec.directory, "package.json");
  const pkg = JSON.parse(readFileSync(path, "utf8"));
  const next = { ...pkg, repository: { type: "git", url: gitUrl } };
  const text = `${JSON.stringify(next, null, 2)}\n`;
  changes.push({ key, path, text });
}
const nextConfig = structuredClone(config);
nextConfig.publication.githubOrganization = owner;
nextConfig.publication.githubRepository = repo;
nextConfig.publication.githubRepositoryUrl = canonical;
nextConfig.publication.repositoryStatus = "set-awaiting-s12-release";
const configText = `${JSON.stringify(nextConfig, null, 2)}\n`;
changes.push({ key: "config", path: CONFIG_PATH, text: configText });

for (const change of changes) {
  if (dryRun) {
    console.log(`[dry-run] 将写入 ${change.path}`);
    if (change.key !== "config") console.log(change.text);
  } else {
    writeFileSync(change.path, change.text);
    console.log(`已写入 ${change.path}`);
  }
}

console.log(`\n公开仓库：${canonical}`);
console.log(`两个 package.json 的 repository.url：${gitUrl}`);
console.log("npmjs.com 的 trusted publisher 配置请使用：GitHub Actions、上述 owner/repo、workflow 文件名 publish-npm.yml、显式允许 npm publish。");
console.log("之后运行：node opensource/scripts/verify-open-source.mjs --release");
console.log("提醒：公开仓库名/组织必须由用户确认；本脚本不创建 GitHub 仓库、不发布 npm。");

#!/usr/bin/env node
// Audits the exact file list npm would publish for both public packages.
//
// Uses `npm pack --dry-run --json` from each package directory (so prepack and
// the package.json `files` field are honoured exactly as for a real publish).
// Every packed path must be explicitly allowed in opensource-config.json; the
// license/notice files must be present, and source/tests/env files must not be.
//
// Usage: node opensource/scripts/check-package-contents.mjs [--json]
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

export const ROOT = fileURLToPath(new URL("../..", import.meta.url));
const config = JSON.parse(readFileSync(join(ROOT, "opensource/open-source-config.json"), "utf8"));

function globToRegExp(pattern) {
  let re = "";
  for (let index = 0; index < pattern.length; index += 1) {
    const char = pattern[index];
    if (char === "*") {
      if (pattern[index + 1] === "*") {
        re += ".*";
        index += 1;
      } else {
        re += "[^/]*";
      }
    } else if (char === "?") {
      re += "[^/]";
    } else {
      re += char.replace(/[.+^${}()|[\]\\]/gu, "\\$&");
    }
  }
  return new RegExp(`^${re}$`, "u");
}

export function checkPackageContents() {
  const problems = [];
  const summaries = [];
  for (const [key, spec] of Object.entries(config.publicPackages)) {
    const directory = join(ROOT, spec.directory);
    const stdout = execFileSync("npm", ["pack", "--dry-run", "--json"], {
      cwd: directory,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "pipe"],
    });
    const start = stdout.indexOf("[");
    const end = stdout.lastIndexOf("]");
    if (start < 0 || end < 0) throw new Error(`${spec.name}: npm pack --json output is not JSON: ${stdout.slice(0, 200)}`);
    const [packed] = JSON.parse(stdout.slice(start, end + 1));
    if (!packed?.files) throw new Error(`${spec.name}: npm pack --json returned no files list`);

    const allowed = spec.packAllowed.map(globToRegExp);
    const names = packed.files.map((file) => file.path).sort();
    const nameSet = new Set(names);
    const required = [
      "package.json", "README.md", "SKILL.md",
      ...spec.licenseFiles,
      ...spec.noticeFiles,
      ...(key === "cli" ? ["dist/cli.js", "dist/index.js", "dist/index.d.ts"] : ["references/recovery.md", "references/templates.md", "references/writeback.md"]),
    ];
    for (const requiredName of required) {
      if (!nameSet.has(requiredName)) problems.push(`${spec.name}: npm pack 缺少必需文件 ${requiredName}`);
    }
    for (const name of names) {
      if (!allowed.some((re) => re.test(name))) problems.push(`${spec.name}: 出现了未授权的打包文件 ${name}`);
      if (/(?:^|\/)(?:src|tests|scripts|node_modules|\.env|\.git|\.secrets|\.artifacts|\.desktop-build)(?:\/|$)/u.test(name)
        || /(?:^|\/)(?:project\.json|tsconfig(?:\.[^/]+)?\.json|package-lock\.json)$/u.test(name)
        || /\.(?:tgz|zip|map|log)$/u.test(name)) {
        problems.push(`${spec.name}: 禁止进入 npm 包的文件 ${name}`);
      }
    }
    if (packed.name !== spec.name) problems.push(`${spec.name}: npm pack name=${packed.name}`);
    if (packed.version !== spec.version) problems.push(`${spec.name}: npm pack version=${packed.version}，期望 ${spec.version}`);
    if (packed.private) problems.push(`${spec.name}: packed metadata is still private`);

    summaries.push({
      key, name: spec.name, version: spec.version, fileCount: names.length,
      files: names, size: packed.size, unpackedSize: packed.unpackedSize,
    });
  }
  return { problems, summaries };
}

const isMain = process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1];
if (isMain) {
  const result = checkPackageContents();
  if (process.argv.includes("--json")) {
    process.stdout.write(`${JSON.stringify(result, null, 2)}\n`);
  } else {
    for (const summary of result.summaries) {
      console.log(`PASS ${summary.name}@${summary.version}: npm pack 共 ${summary.fileCount} 个文件（tgz ${summary.size} 字节，解包 ${summary.unpackedSize} 字节）`);
      for (const file of summary.files) console.log(`    ${file}`);
    }
    if (result.problems.length === 0) {
      console.log("PASS：两个包的 npm pack 文件清单只含公开白名单内容，许可/声明齐全，无源码、测试、环境或内部文件。");
    } else {
      console.log(`FAIL：${result.problems.length} 个问题：`);
      for (const problem of result.problems) console.log(`  - ${problem}`);
    }
  }
  process.exitCode = result.problems.length === 0 ? 0 : 1;
}

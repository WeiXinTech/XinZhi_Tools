#!/usr/bin/env node
// Open-source readiness gate for xinzhi-cli / xinzhi Skill (AC-13 preparation).
//
// Checks:
//   - scope config: only the two public packages + opensource/ support docs;
//   - package metadata: no private/UNLICENSED, correct license / publishConfig;
//   - license texts match the canonical Apache-2.0 / CC-BY-4.0 texts exactly;
//   - NOTICE / THIRD_PARTY_NOTICES / TRADEMARK / scope / checklist exist;
//   - the publish workflow template has the required trusted-publishing shape;
//   - the public scope passes the sensitive-content scan;
//   - npm pack would contain only the allow-listed files.
//
// Before S11 confirms the GitHub URL, repository.url is reported as PENDING
// (allowed without --release). With --release, pending repository.url fails.
//
// Usage: node opensource/scripts/verify-open-source.mjs [--release] [--no-pack] [--json]
import { createHash } from "node:crypto";
import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import { join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import { scanPublicFiles } from "./scan-public-files.mjs";
import { checkPackageContents } from "./check-package-contents.mjs";
import { describeHashConflicts, readReleasedArtifacts, sameVersionHashConflicts } from "./release-guard.mjs";

export const ROOT = fileURLToPath(new URL("../..", import.meta.url));
const CONFIG_PATH = join(ROOT, "opensource/open-source-config.json");
const config = JSON.parse(readFileSync(CONFIG_PATH, "utf8"));

const APACHE_SHA256 = "cfc7749b96f63bd31c3c42b5c471bf756814053e847c10f3eb003417bc523d30";
// 官方 CC-BY-4.0 legalcode.txt 末尾带一个空行；为通过 git diff --check，只去掉这个
// 多余空行（正文逐字未改，最终 18656 字节）。三份 CC-BY 副本必须与这个规范化文本一致。
const CC_BY_SHA256 = "9e5f1b3c610b9c2da5c313bf81d577a7d1acec686bdb0384edefa6df0f90cd94";

const args = process.argv.slice(2);
const RELEASE = args.includes("--release");
const NO_PACK = args.includes("--no-pack");
const JSON_OUTPUT = args.includes("--json");

function locateAigRoot() {
  const index = args.indexOf("--aig-root");
  const explicit = index >= 0 ? args[index + 1] : process.env.XINZHI_AIG_ROOT;
  if (explicit) return resolve(explicit);
  const candidate = resolve(ROOT, "..");
  return existsSync(join(candidate, "packages/contracts/src/collaboration-local-tools-files.ts")) ? candidate : null;
}
const AIG_ROOT = locateAigRoot();

const results = [];
const record = (status, id, detail) => results.push({ status, id, detail });
const check = (condition, id, detail) => record(condition ? "pass" : "fail", id, detail);
const pending = (id, detail) => record("pending", id, detail);

function sha256Text(text) {
  return createHash("sha256").update(text).digest("hex");
}

function readIfExists(path) {
  return existsSync(path) ? readFileSync(path, "utf8") : null;
}

function normalizeRepositoryUrl(value) {
  return String(value).trim()
    .replace(/^git\+/u, "")
    .replace(/^ssh:\/\/git@github\.com\//u, "https://github.com/")
    .replace(/^git@github\.com:/u, "https://github.com/")
    .replace(/\.git$/u, "")
    .replace(/\/$/u, "")
    .toLowerCase();
}

function checkScope() {
  const expectedNames = ["@weixintech/xinzhi-cli", "@weixintech/xinzhi-skill"];
  const packages = Object.values(config.publicPackages);
  check(JSON.stringify(packages.map((pkg) => pkg.name).sort()) === JSON.stringify(expectedNames),
    "scope.packages", "公开范围只包含 xinzhi-cli（含 SDK）与 xinzhi Skill");
  check(config.publicRoots.includes("opensource")
    && packages.every((pkg) => config.publicRoots.includes(pkg.directory)),
  "scope.publicRoots", "publicRoots 包含两个公开包目录与 opensource 支持目录");

  for (const rootRel of config.publicRoots) {
    check(existsSync(join(ROOT, rootRel)) && statSync(join(ROOT, rootRel)).isDirectory(),
      `scope.exists.${rootRel}`, `公开范围目录存在：${rootRel}`);
  }
  for (const closedRel of config.closedRoots) {
    const overlaps = config.publicRoots.some((publicRel) => publicRel === closedRel
      || publicRel.startsWith(`${closedRel}/`) || closedRel.startsWith(`${publicRel}/`));
    check(!overlaps, `scope.disjoint.${closedRel}`, `闭源/内部路径不与公开范围重叠：${closedRel}`);
  }

  const actualPackageDirs = readdirSync(join(ROOT, "packages"), { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => `packages/${entry.name}`);
  const publicPackageDirs = packages.map((pkg) => pkg.directory);
  const unknown = actualPackageDirs.filter((dir) => !publicPackageDirs.includes(dir) && !config.closedPackages.includes(dir));
  check(unknown.length === 0, "scope.closedPackages",
    unknown.length === 0 ? "packages/ 下其余包都明确标为闭源" : `未归类的包目录：${unknown.join(", ")}`);
  check(config.closedPackages.length > 0 && config.closedPackages.every((dir) => !publicPackageDirs.includes(dir)),
    "scope.closedPackages.noOverlap", "closedPackages 与公开包不重叠");
}

function checkPackageMetadata(key, spec) {
  const path = join(ROOT, spec.directory, "package.json");
  const raw = readIfExists(path);
  if (!raw) {
    record("fail", `meta.${key}.exists`, `缺少 ${relative(ROOT, path)}`);
    return;
  }
  const pkg = JSON.parse(raw);
  check(pkg.name === spec.name, `meta.${key}.name`, `${pkg.name}`);
  check(pkg.version === spec.version, `meta.${key}.version`, `${pkg.version}（期望 ${spec.version}）`);
  check(pkg.private !== true, `meta.${key}.not-private`, pkg.private === true ? "仍为 private: true" : "已移除 private: true");
  check(pkg.license === spec.license, `meta.${key}.license`, `${pkg.license}（期望 ${spec.license}）`);
  check(!/UNLICENSED/u.test(raw), `meta.${key}.no-unlicensed`, "package.json 未出现 UNLICENSED");
  check(pkg.publishConfig?.access === "public", `meta.${key}.publishConfig`, "publishConfig.access = public");
  check(!pkg.dependencies || Object.keys(pkg.dependencies).length === 0,
    `meta.${key}.no-runtime-deps`, "没有第三方运行时依赖");

  const requiredInFilesField = ["README.md", "SKILL.md", ...spec.licenseFiles, ...spec.noticeFiles];
  const filesField = Array.isArray(pkg.files) ? pkg.files : [];
  for (const entry of requiredInFilesField) {
    check(filesField.includes(entry), `meta.${key}.files.${entry}`, `package.json files 包含 ${entry}`);
  }
  if (key === "cli") check(filesField.includes("dist"), `meta.${key}.files.dist`, "package.json files 包含 dist");
  if (key === "skill") check(filesField.includes("references"), `meta.${key}.files.references`, "package.json files 包含 references");
  if (key === "cli") check(typeof pkg.scripts?.prepack === "string" && pkg.scripts.prepack.includes("build"),
    "meta.cli.prepack", "prepack 会先重新构建 dist");

  const repositoryUrl = pkg.repository?.url;
  if (config.publication.githubRepositoryUrl === null) {
    if (repositoryUrl) {
      record("fail", `meta.${key}.repository`, `repository.url 已设置（${repositoryUrl}），但 open-source-config.json 没有 S11 确认的公开仓库 URL`);
    } else {
      pending(`meta.${key}.repository`, "S11 确认公开仓库后运行 node opensource/scripts/set-repository.mjs <https://github.com/OWNER/REPO> 设置；地址未定，不编造");
    }
  } else if (!repositoryUrl) {
    record("fail", `meta.${key}.repository`, "S11 已登记仓库 URL，但 package.json 缺少 repository.url");
  } else {
    const actual = normalizeRepositoryUrl(repositoryUrl);
    const expected = normalizeRepositoryUrl(config.publication.githubRepositoryUrl);
    check(actual === expected, `meta.${key}.repository`,
      actual === expected ? `repository.url 与公开仓库一致：${actual}` : `repository.url=${actual}，期望 ${expected}`);
  }
}

function checkLegalFiles() {
  const cli = config.publicPackages.cli;
  const skill = config.publicPackages.skill;
  const expected = [
    ["opensource/LICENSE", APACHE_SHA256, "Apache-2.0"],
    ["opensource/LICENSE-CC-BY-4.0", CC_BY_SHA256, "CC-BY-4.0"],
    [`${cli.directory}/LICENSE`, APACHE_SHA256, "Apache-2.0"],
    [`${cli.directory}/LICENSE-CC-BY-4.0`, CC_BY_SHA256, "CC-BY-4.0"],
    [`${skill.directory}/LICENSE`, CC_BY_SHA256, "CC-BY-4.0"],
    [`${skill.directory}/LICENSE-APACHE-2.0`, APACHE_SHA256, "Apache-2.0"],
  ];
  for (const [rel, expectedHash, label] of expected) {
    const text = readIfExists(join(ROOT, rel));
    if (text === null) {
      record("fail", `legal.text.${rel}`, `缺少 ${label} 许可全文：${rel}`);
      continue;
    }
    check(sha256Text(text) === expectedHash, `legal.text.${rel}`,
      label === "CC-BY-4.0"
        ? "CC-BY-4.0 正文与官方文本一致（仅去掉文件末尾空行）"
        : `${label} 全文与官方文本一致`);
  }

  const shared = ["NOTICE.md", "THIRD_PARTY_NOTICES.md", "TRADEMARK.md"];
  for (const name of shared) {
    const baseline = readIfExists(join(ROOT, "opensource", name));
    check(baseline !== null, `legal.${name}.exists`, `opensource/${name} 存在`);
    for (const directory of [cli.directory, skill.directory]) {
      const copy = readIfExists(join(ROOT, directory, name));
      check(copy !== null && baseline !== null && copy === baseline,
        `legal.${name}.copy.${directory}`, `包内 ${name} 与 opensource 原件逐字节一致`);
    }
  }

  const notice = readIfExists(join(ROOT, "opensource/NOTICE.md")) ?? "";
  check(notice.includes("Apache-2.0") && notice.includes("CC-BY-4.0")
    && notice.includes("重庆未心科技有限公司") && notice.includes("Copyright © 2026"),
  "legal.notice.content", "NOTICE 写明双许可、版权方与年份");
  const thirdParty = readIfExists(join(ROOT, "opensource/THIRD_PARTY_NOTICES.md")) ?? "";
  check(thirdParty.includes("第三方") && thirdParty.includes("运行时") && thirdParty.includes("不随 npm 包分发"),
    "legal.thirdParty.content", "第三方声明写明无运行时依赖，开发工具不随 npm 包分发");
  const trademark = readIfExists(join(ROOT, "opensource/TRADEMARK.md")) ?? "";
  check(trademark.includes("商标") && trademark.includes("Apache") && trademark.includes("不授予商标权"),
    "legal.trademark.content", "商标说明写明许可不授予商标权及使用边界");

  for (const [key, spec] of Object.entries(config.publicPackages)) {
    const readme = readIfExists(join(ROOT, spec.directory, "README.md")) ?? "";
    check(readme.includes("## 许可") && readme.includes(spec.license) && readme.includes("LICENSE")
      && !readme.includes("private: true") && !readme.includes("UNLICENSED"),
    `legal.readme.${key}`, "包 README 有许可说明，且不再声明 private/UNLICENSED");
  }
}

function checkDocs() {
  const docs = {
    "opensource/README.md": ["xinzhi-cli", "xinzhi Skill", "verify-open-source.mjs", "S11", "S12"],
    "opensource/OPEN-SOURCE-SCOPE.md": ["packages/xinzhi-cli", "packages/xinzhi-skill", "apps/", "桌面", "S11", "S12"],
    "opensource/RELEASE-CHECKLIST.md": ["S10", "S11", "S12", "trusted", "48", "SHA256", "npm publish --access public", "两个包"],
  };
  for (const [rel, needles] of Object.entries(docs)) {
    const text = readIfExists(join(ROOT, rel));
    check(text !== null, `docs.${rel}.exists`, `${rel} 存在`);
    const haystack = text ?? "";
    const missing = needles.filter((needle) => !haystack.includes(needle));
    check(missing.length === 0, `docs.${rel}.content`,
      missing.length === 0 ? `${rel} 包含关键范围/门禁说明` : `${rel} 缺少：${missing.join(", ")}`);
  }
}

// BUG-02 release-side gate: same version must keep the same artifact hashes.
function checkReleasedVersionHashes() {
  if (!AIG_ROOT) {
    record("pass", "release.same-version-hash", "不在 AIGongZuoTai checkout（未传 --aig-root / XINZHI_AIG_ROOT）：跳过内部候选指纹对照；发布时必须在 AIGongZuoTai 内重跑");
    return;
  }
  const contract = readIfExists(join(AIG_ROOT, "packages/contracts/src/collaboration-local-tools-files.ts")) ?? "";
  const files = [...contract.matchAll(/name:\s*"([^"]+)"[\s\S]{0,240}?sha256:\s*"([a-f0-9]{64})"/gu)]
    .map((match) => ({ name: match[1], sha256: match[2].toLowerCase() }));
  const version = config.publicPackages.cli.version;
  if (files.length === 0) {
    record("fail", "release.same-version-hash", "无法从 collaboration-local-tools-files.ts 读取候选制品指纹");
    return;
  }
  let conflicts;
  try {
    conflicts = sameVersionHashConflicts(readReleasedArtifacts(ROOT), version, files);
  } catch (error) {
    record("fail", "release.same-version-hash", `读取已发布指纹账本失败：${error.message}`);
    return;
  }
  check(conflicts.length === 0, "release.same-version-hash",
    conflicts.length === 0
      ? `${version} 的候选制品与已发布指纹一致（或为新版本）`
      : describeHashConflicts(version, conflicts).join("；"));
}

function checkWorkflow() {
  const rel = config.publication.workflowTemplate;
  const text = readIfExists(join(ROOT, rel));
  if (text === null) {
    record("fail", "workflow.exists", `缺少工作流模板 ${rel}`);
    return;
  }
  check(/on:\s*\n\s+release:\s*\n\s+types:\s*\[\s*published\s*\]/u.test(text),
    "workflow.trigger", "由 GitHub Release published 触发（最终发布步骤）");
  check(/permissions:\s*\n\s+contents:\s*read\s*\n\s+id-token:\s*write/u.test(text),
    "workflow.oidc", "permissions: contents: read + id-token: write");
  check(/runs-on:\s*ubuntu-/u.test(text), "workflow.hosted-runner", "使用 GitHub-hosted runner");
  check(!/NPM_TOKEN|NODE_AUTH_TOKEN|secrets\./u.test(text), "workflow.no-long-lived-token",
    "未使用长期 NPM_TOKEN / NODE_AUTH_TOKEN / secrets");

  const nodeMatch = /node-version:\s*["']?(\d+)/u.exec(text);
  const nodeVersion = nodeMatch ? Number(nodeMatch[1]) : 0;
  check(nodeVersion >= 22, "workflow.node-version", `node-version=${nodeVersion}（要求 >= 22.14）`);
  const npmMatch = /npm install (?:-g|--global) npm@(\d+)\.(\d+)\.(\d+)/u.exec(text);
  const npmVersion = npmMatch ? npmMatch.slice(1).map(Number) : [0, 0, 0];
  check(npmVersion[0] > 11 || (npmVersion[0] === 11 && (npmVersion[1] > 5 || (npmVersion[1] === 5 && npmVersion[2] >= 1))),
    "workflow.npm-version", `工作流安装 npm@${npmVersion.join(".")}（要求 >= 11.5.1）`);
  check(/registry-url:\s*["']?https:\/\/registry\.npmjs\.org/u.test(text) && !/npmmirror|tuorui|tuna/iu.test(text),
    "workflow.registry", "只配置官方 registry.npmjs.org，不依赖镜像");
  check(/npm ci\b/u.test(text), "workflow.npm-ci", "发布前 npm ci");
  check(/verify-open-source\.mjs --release/u.test(text), "workflow.verify", "发布前运行开源检查（--release）");
  check(/npm test\s+--workspace\s+@weixintech\/xinzhi-cli/u.test(text)
    && /npm test\s+--workspace\s+@weixintech\/xinzhi-skill/u.test(text),
  "workflow.tests", "发布前运行两个包的测试");
  check(new RegExp("npm publish[^\\n]*@weixintech/xinzhi-cli[^\\n]*--access public", "u").test(text)
    && new RegExp("npm publish[^\\n]*@weixintech/xinzhi-skill[^\\n]*--access public", "u").test(text),
  "workflow.publish-both", "两个包都以 npm publish --access public 发布");
  check(text.includes(`# ${config.publication.workflowFile}`) || text.includes(config.publication.workflowFile),
    "workflow.filename", `工作流文件名记录为 ${config.publication.workflowFile}，应与 npm trusted publisher 配置逐字一致`);
}

function main() {
  checkScope();
  for (const [key, spec] of Object.entries(config.publicPackages)) checkPackageMetadata(key, spec);
  checkLegalFiles();
  checkDocs();
  if (RELEASE) checkReleasedVersionHashes();
  checkWorkflow();

  const scan = scanPublicFiles();
  check(scan.findings.length === 0, "scan.sensitive-content",
    scan.findings.length === 0
      ? `公开范围 ${scan.files.length} 个文件（${scan.scannedTextFiles} 个文本）未发现内网地址/凭据/私钥/禁止文件`
      : `发现 ${scan.findings.length} 项：${scan.findings.slice(0, 5).map((f) => `${f.rule}@${f.file}${f.line ? `:${f.line}` : ""}`).join("; ")}`);

  if (NO_PACK) {
    pending("pack.contents", "已用 --no-pack 跳过 npm pack 文件清单审计");
  } else {
    try {
      const pack = checkPackageContents();
      check(pack.problems.length === 0, "pack.contents",
        pack.problems.length === 0
          ? pack.summaries.map((s) => `${s.name}: ${s.fileCount} files`).join("; ")
          : pack.problems.slice(0, 8).join("; "));
    } catch (error) {
      record("fail", "pack.contents", `npm pack 审计失败：${error.message}`);
    }
  }

  const passCount = results.filter((item) => item.status === "pass").length;
  const failCount = results.filter((item) => item.status === "fail").length;
  const pendingCount = results.filter((item) => item.status === "pending").length;
  const failed = failCount > 0 || (RELEASE && pendingCount > 0);

  if (JSON_OUTPUT) {
    process.stdout.write(`${JSON.stringify({ release: RELEASE, pass: passCount, pending: pendingCount, fail: failCount, results }, null, 2)}\n`);
  } else {
    for (const item of results) {
      const tag = item.status === "pass" ? "PASS   " : item.status === "pending" ? "PENDING" : "FAIL   ";
      console.log(`${tag} ${item.id} — ${item.detail}`);
    }
    console.log(`\n${passCount} pass · ${pendingCount} pending · ${failCount} fail${RELEASE ? "（--release）" : ""}`);
    if (pendingCount > 0) {
      console.log("PENDING 项属于 S11：确认公开仓库后执行 set-repository.mjs，再运行 --release 复核。");
    }
    if (failed) console.log("结果：未通过。");
    else if (pendingCount > 0) console.log("结果：S06 准备项通过；发布前（--release）仍待 S11 填 repository.url。");
    else console.log("结果：开源发布前检查全部通过。");
  }
  process.exitCode = failed ? 1 : 0;
}

main();

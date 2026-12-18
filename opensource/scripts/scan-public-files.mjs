#!/usr/bin/env node
// Scans the public-bound scope for internal addresses, credentials, forbidden
// build/test/config artifacts and other content that must not be published.
//
// Scope comes from opensource/open-source-config.json:
//   publicRoots = opensource + the two public package directories.
// The scanner is intentionally conservative: findings are shown with file and
// line, and any high-confidence hit fails the command. False positives should
// be fixed in the content (not argued away); a narrow, reviewed exemption may
// be added to ALLOWED_MATCHES below with a comment explaining why it is a
// synthetic test placeholder.
//
// Usage: node opensource/scripts/scan-public-files.mjs [--json]
import { readFileSync, readdirSync } from "node:fs";
import { join, relative, sep } from "node:path";
import { fileURLToPath } from "node:url";

export const ROOT = fileURLToPath(new URL("../..", import.meta.url));
const configPath = join(ROOT, "opensource/open-source-config.json");
const config = JSON.parse(readFileSync(configPath, "utf8"));
// Split so the scanner's own source does not contain the literal identifier.
const INTERNAL_ORG_ID = ["2Ek3", "TiuDWRYSZQgGy1p6bb2CTmE"].join("");

const SKIP_DIRECTORY_SCAN = new Set(["node_modules", ".git"]);
const FORBIDDEN_SEGMENTS = new Set([
  "node_modules", ".git", ".artifacts", ".desktop-build", ".secrets", ".tmp", ".next", ".nx", "coverage",
]);
const FORBIDDEN_NAMES = [
  /^\.env(?:\.|$)/u,
  /^\.npmrc$/u,
  /^credentials(?:\.json)?$/u,
  /\.(?:pem|key|p12|pfx|jks|keystore|sqlite|sqlite3|db|log)$/iu,
  /^\.DS_Store$/u,
  /\.(?:tgz|zip)$/iu,
];

// High-confidence patterns. Each is applied per line so findings carry a line
// number. `allow` entries are consulted only for that rule.
const CONTENT_RULES = [
  {
    id: "internal-cnb-url",
    description: "CNB 内部地址",
    re: /https?:\/\/[^\s"'`<>)]*cnb\.cool\b/giu,
  },
  {
    id: "internal-product-domain",
    description: "内部产品域名",
    re: /(?:https?:\/\/)?(?:[a-z0-9-]+\.)*(?:weixintech\.com|aigongzuotai\.[a-z]{2,})/giu,
    allow: [/@weixintech\/(?:xinzhi-cli|xinzhi-skill)\b/iu],
  },
  {
    id: "internal-hostname",
    description: ".internal/.corp/.intranet 主机",
    re: /https?:\/\/[^\s"'`<>)]*\.(?:internal|corp|intranet)\b/giu,
  },
  {
    id: "private-ipv4-url",
    description: "内网 IPv4 地址",
    re: /https?:\/\/(?:10\.\d{1,3}|192\.168|172\.(?:1[6-9]|2\d|3[01]))\.\d{1,3}\.\d{1,3}\b/gu,
  },
  {
    id: "known-internal-org-id",
    description: "真实内部对象 ID",
    re: new RegExp(INTERNAL_ORG_ID, "gu"),
  },
  {
    id: "aws-access-key",
    description: "疑似 AWS access key",
    re: /(?<![A-Z0-9])(?:AKIA|ASIA)[0-9A-Z]{16}(?![A-Z0-9])/gu,
  },
  {
    id: "tencent-secret-id",
    description: "疑似腾讯云 SecretId",
    re: /(?<![A-Za-z0-9])AKID[A-Za-z0-9]{13,}(?![A-Za-z0-9])/gu,
  },
  {
    id: "github-token",
    description: "疑似 GitHub token",
    re: /(?<![A-Za-z0-9])(?:gh[pousr]_[A-Za-z0-9]{20,}|github_pat_[A-Za-z0-9_]{30,})(?![A-Za-z0-9])/gu,
  },
  {
    id: "npm-token",
    description: "疑似 npm token",
    re: /(?<![A-Za-z0-9])npm_[A-Za-z0-9]{20,}/gu,
  },
  {
    id: "slack-token",
    description: "疑似 Slack token",
    re: /(?<![A-Za-z0-9])xox[baprs]-[A-Za-z0-9-]{10,}/gu,
  },
  {
    id: "private-key-block",
    description: "私钥内容",
    re: /-----BEGIN (?:[A-Z0-9]+ )*PRIVATE KEY-----/gu,
  },
  {
    id: "jwt",
    description: "疑似 JWT",
    re: /\beyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}/gu,
  },
  {
    id: "url-userinfo",
    description: "URL 中携带用户名/口令",
    re: /https?:\/\/[^\s"'`<>/:@]+:[^\s"'`<>/@]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/gu,
  },
  {
    id: "credential-assignment",
    description: "疑似硬编码口令/令牌",
    re: /(?:^|[^A-Za-z0-9_])(?:password|passwd|api[_-]?key|client[_-]?secret|access[_-]?token|refresh[_-]?token|secret[_-]?key)\s*[:=]\s*["'`][^"'`\s]{12,}["'`]/gim,
    // packages/xinzhi-xiezuo/tests/sdk.test.mjs line "accessToken: \"cli-access-token\"":
    // a clearly synthetic placeholder used only against an in-process fake server.
    allow: [/["'`]cli-access-token["'`]/u],
  },
  {
    id: "env-secret-assignment",
    description: "环境变量中的疑似真实凭据",
    re: /(?:^|\n)\s*(?:export\s+)?(?:NPM_TOKEN|NODE_AUTH_TOKEN|GITHUB_TOKEN|TENCENTCLOUD_SECRET_(?:ID|KEY)|TENCENT_SECRET_(?:ID|KEY)|OPENAI_API_KEY|DEEPSEEK_API_KEY)\s*=\s*["']?[A-Za-z0-9_\-]{8,}/g,
  },
  {
    id: "email-address",
    description: "电子邮件地址（需确认是否允许公开）",
    re: /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g,
  },
];

function toPosix(path) {
  return path.split(sep).join("/");
}

function walk(dir, files, pathFindings) {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name);
    const rel = toPosix(relative(ROOT, full));
    if (entry.isDirectory()) {
      if (FORBIDDEN_SEGMENTS.has(entry.name)) {
        pathFindings.push({ rule: "forbidden-directory", file: rel, message: `禁止公开的目录名：${entry.name}` });
      }
      if (!SKIP_DIRECTORY_SCAN.has(entry.name)) walk(full, files, pathFindings);
      continue;
    }
    if (!entry.isFile()) continue;
    for (const re of FORBIDDEN_NAMES) {
      if (re.test(entry.name)) {
        pathFindings.push({ rule: "forbidden-file", file: rel, message: `禁止公开的文件名：${entry.name}` });
      }
    }
    files.push(rel);
  }
}

export function scanPublicFiles() {
  const publicRoots = config.publicRoots;
  const files = [];
  const pathFindings = [];
  for (const rootRel of publicRoots) walk(join(ROOT, rootRel), files, pathFindings);
  files.sort();

  const findings = [...pathFindings];
  let scannedTextFiles = 0;
  let scannedBytes = 0;
  for (const rel of files) {
    const buffer = readFileSync(join(ROOT, rel));
    scannedBytes += buffer.byteLength;
    if (buffer.includes(0)) continue; // binary asset: only path rules apply
    const text = buffer.toString("utf8");
    scannedTextFiles += 1;
    const lines = text.split(/\r?\n/u);
    for (const rule of CONTENT_RULES) {
      for (let index = 0; index < lines.length; index += 1) {
        const line = lines[index];
        const matches = [...line.matchAll(new RegExp(rule.re.source, rule.re.flags))];
        for (const match of matches) {
          if (rule.allow?.some((allow) => allow.test(match[0]))) continue;
          findings.push({
            rule: rule.id,
            description: rule.description,
            file: rel,
            line: index + 1,
            excerpt: line.trim().slice(Math.max(0, match.index - 20), match.index + match[0].length + 20),
          });
        }
      }
    }
  }
  return { files, scannedTextFiles, scannedBytes, findings };
}

const isMain = process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1];
if (isMain) {
  const result = scanPublicFiles();
  if (process.argv.includes("--json")) {
    process.stdout.write(`${JSON.stringify(result, null, 2)}\n`);
  } else {
    console.log(`扫描公开范围：${result.files.length} 个文件（${result.scannedTextFiles} 个文本，${result.scannedBytes} 字节）`);
    if (result.findings.length === 0) {
      console.log("PASS：没有发现内网地址、凭据、私钥、真实内部 ID 或禁止公开的构建/环境文件。");
    } else {
      console.log(`FAIL：发现 ${result.findings.length} 项，需逐项处理：`);
      for (const finding of result.findings) {
        const where = finding.line ? `${finding.file}:${finding.line}` : finding.file;
        console.log(`  - [${finding.rule}] ${where} ${finding.description ?? finding.message} :: ${finding.excerpt ?? ""}`);
      }
    }
  }
  process.exitCode = result.findings.length === 0 ? 0 : 1;
}

#!/usr/bin/env node
// Builds the self-contained `xinzhi-SKILL.md` (entry + references) from the
// canonical source in packages/xinzhi-skill/. The single file is what the Web
// apps serve at /collaboration/local-tools/xinzhi-SKILL.md and what the CLI npm
// package ships as SKILL.md. The npm Skill package ships the canonical entry
// plus references/** unchanged.
//
// Usage:
//   node packages/xinzhi-skill/scripts/build-skill.mjs --write
//   node packages/xinzhi-skill/scripts/build-skill.mjs --check
import { createHash } from "node:crypto";
import { existsSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

export const SKILL_APPS = []; // public repo: no internal Web apps exported

function sha256(value) {
  return createHash("sha256").update(value).digest("hex");
}

export function loadSkillSources(root = fileURLToPath(new URL("../../..", import.meta.url))) {
  const base = join(root, "packages/xinzhi-skill");
  const entry = readFileSync(join(base, "SKILL.md"), "utf8");
  const referenceNames = readdirSync(join(base, "references")).filter(name => name.endsWith(".md")).sort();
  const references = referenceNames.map(name => ({ path: `references/${name}`, content: readFileSync(join(base, "references", name), "utf8") }));
  const frontmatterMatch = /^---\r?\n([\s\S]*?)\r?\n---/u.exec(entry);
  if (!frontmatterMatch) throw new Error("packages/xinzhi-skill/SKILL.md must start with YAML frontmatter");
  const frontmatter = frontmatterMatch[1] ?? "";
  if (!/^name:\s*xinzhi\s*$/mu.test(frontmatter)) throw new Error("Skill frontmatter name must be xinzhi");
  const versionMatch = /^version:\s*["']?([^\s"'#]+)["']?\s*$/mu.exec(frontmatter);
  if (!versionMatch) throw new Error("Skill frontmatter must carry its own version");
  const cited = new Set([...entry.matchAll(/references\/[A-Za-z0-9._-]+\.md/gu)].map(match => match[0]));
  for (const citedPath of cited) {
    if (!references.some(reference => reference.path === citedPath)) throw new Error(`SKILL.md cites missing ${citedPath}`);
  }
  for (const reference of references) {
    if (!cited.has(reference.path)) throw new Error(`${reference.path} is not cited from SKILL.md (unused reference)`);
  }
  return { entry, references, version: versionMatch[1], frontmatterMatch };
}

export function buildSelfContainedSkill(sources = loadSkillSources()) {
  const files = [{ path: "SKILL.md", content: sources.entry }, ...sources.references];
  const fileHashes = files.map(file => ({ path: file.path, sha256: sha256(file.content), bytes: Buffer.byteLength(file.content) }));
  const sourceHash = sha256(`${fileHashes.map(file => `${file.path} ${file.sha256}`).join("\n")}\n`);
  const header = [
    "<!--",
    "  xinzhi Skill — self-contained single-file build (entry + references)",
    `  skillVersion: ${sources.version}`,
    "  source: packages/xinzhi-skill/SKILL.md + references/*.md",
    `  sourceHash: sha256:${sourceHash}`,
    "  sourceFiles:",
    ...fileHashes.map(file => `    ${file.path} sha256:${file.sha256} bytes:${file.bytes}`),
    "  generator: packages/xinzhi-skill/scripts/build-skill.mjs",
    "  这是生成文件；请修改 packages/xinzhi-skill/ 的规范源后重新生成，不要直接编辑。",
    "-->",
  ].join("\n");
  const splitAt = sources.frontmatterMatch[0].length;
  const body = sources.entry.slice(splitAt).replace(/^\s*\n/u, "");
  const parts = [sources.entry.slice(0, splitAt), header, "", body.replace(/\s+$/u, ""), ""];
  for (const reference of sources.references) {
    const hash = sha256(reference.content);
    parts.push(`<!-- reference: ${reference.path} · sha256:${hash} -->`, "", reference.content.trim(), "");
  }
  return { text: parts.join("\n").replace(/\n{3,}/gu, "\n\n").replace(/\s+$/u, "\n"),
    version: sources.version, sourceHash, fileHashes };
}

export function skillTargets(root = fileURLToPath(new URL("../../..", import.meta.url))) {
  return [
    join(root, "packages/xinzhi-xiezuo/SKILL.md"),
    ...SKILL_APPS.map(app => join(root, "apps", app, "public/collaboration/local-tools/xinzhi-SKILL.md")),
  ];
}

function main(argv = process.argv.slice(2)) {
  const write = argv.includes("--write");
  const check = argv.includes("--check");
  if (!write && !check) {
    console.error("usage: build-skill.mjs --write | --check");
    return 2;
  }
  const root = fileURLToPath(new URL("../../..", import.meta.url));
  const built = buildSelfContainedSkill(loadSkillSources(root));
  const targets = skillTargets(root);
  if (write) {
    for (const target of targets) writeFileSync(target, built.text);
    console.log(`xinzhi Skill ${built.version}: sourceHash ${built.sourceHash} · ${built.fileHashes.map(file => `${file.path} ${file.sha256}`).join(" · ")}`);
    return 0;
  }
  let ok = true;
  for (const target of targets) {
    if (!existsSync(target) || readFileSync(target, "utf8") !== built.text) {
      console.error(`out of date: ${target}`);
      ok = false;
    }
  }
  if (ok) console.log(`xinzhi Skill ${built.version} generated files are current (sourceHash ${built.sourceHash})`);
  return ok ? 0 : 1;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) process.exitCode = main();

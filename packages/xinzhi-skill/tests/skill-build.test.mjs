import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { loadSkillSources, buildSelfContainedSkill, skillTargets, SKILL_APPS } from "../scripts/build-skill.mjs";

const root = fileURLToPath(new URL("../../..", import.meta.url));
const skillRoot = join(root, "packages/xinzhi-skill");

test("canonical xinzhi Skill has an independently versioned entry plus cited references", () => {
  const sources = loadSkillSources(root);
  const pkg = JSON.parse(readFileSync(join(skillRoot, "package.json"), "utf8"));
  assert.equal(pkg.name, "@weixintech/xinzhi-skill");
  assert.equal(pkg.version, sources.version);
  assert.equal(pkg.xinzhi.minimumCompatible, "0.1.3");
  assert(pkg.files.includes("SKILL.md") && pkg.files.includes("references"));
  assert(sources.entry.startsWith("---\nname: xinzhi\nversion: "));
  assert.deepEqual(readdirSync(join(skillRoot, "references")).filter(name => name.endsWith(".md")).sort(),
    ["read-analysis.md", "recovery.md", "templates.md", "writeback.md"]);
  for (const reference of sources.references) {
    assert(sources.entry.includes(reference.path), `entry cites ${reference.path}`);
    assert(reference.content.length > 100);
  }
  assert(sources.entry.includes("skills/xinzhi/SKILL.md"));
  assert(sources.entry.includes("skills/xinzhi-xiezuo"));
  assert(sources.entry.includes("references/"));
});

test("the generated single file contains entry + references and a source version/hash header", () => {
  const sources = loadSkillSources(root);
  const built = buildSelfContainedSkill(sources);
  assert(built.text.startsWith("---\nname: xinzhi\nversion: "), "frontmatter stays first");
  assert(built.text.includes(`skillVersion: ${sources.version}`));
  assert(built.text.includes(`sourceHash: sha256:${built.sourceHash}`));
  assert.match(built.sourceHash, /^[a-f0-9]{64}$/u);
  for (const file of built.fileHashes) {
    assert(built.text.includes(`sha256:${file.sha256}`), `header lists ${file.path}`);
  }
  for (const reference of sources.references) {
    assert(built.text.includes(reference.content.trim().split("\n").at(-1)), `single file embeds ${reference.path}`);
    assert(built.text.includes(`<!-- reference: ${reference.path}`));
  }
  assert(built.text.includes("taskBriefReview") && built.text.includes("内置默认模板只读"),
    "merged single file still carries reference content");
});

test("every app and CLI package ship the current generated single file", () => {
  const built = buildSelfContainedSkill(loadSkillSources(root));
  for (const target of skillTargets(root)) assert.equal(readFileSync(target, "utf8"), built.text, target);
  for (const app of SKILL_APPS) {
    assert(readFileSync(join(root, "apps", app, "public/collaboration/local-tools/xinzhi-SKILL.md"), "utf8").includes("sourceHash: sha256:"));
  }
});

test("xinzhi Skill states step ownership rules, examples and controlled repair boundaries", () => {
  const sources = loadSkillSources(root);
  for (const phrase of ["步骤归属硬规则", "createSteps", "workflow adopt", "--create-steps", "ownerObjectId",
    "顶层独立任务", "STEP_NOT_OWNED", "repair-step-ownership"]) {
    assert(sources.entry.includes(phrase), `SKILL.md must cover ${phrase}`);
  }
  const writebackDoc = sources.references.find(reference => reference.path === "references/writeback.md");
  const templatesDoc = sources.references.find(reference => reference.path === "references/templates.md");
  assert(writebackDoc.content.includes("不要先裸") && writebackDoc.content.includes("ownerObjectId"));
  assert(writebackDoc.content.includes("STEP_NOT_OWNED") && writebackDoc.content.includes("repair-step-ownership"));
  assert(templatesDoc.content.includes("createSteps") && templatesDoc.content.includes("不要先裸"));
  assert(templatesDoc.content.includes("顶层独立任务") && templatesDoc.content.includes("STEP_NOT_OWNED"));
});

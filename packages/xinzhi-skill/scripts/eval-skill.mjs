#!/usr/bin/env node
// Static, executable Skill scenario eval. It checks that the self-contained
// Skill shipped to an Agent actually carries the guidance each scenario needs.
// This is a deterministic coverage check; it is not a substitute for a human
// judge observing a fresh Agent run.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { loadSkillSources, buildSelfContainedSkill } from "./build-skill.mjs";

const root = fileURLToPath(new URL("../../..", import.meta.url));
const built = buildSelfContainedSkill(loadSkillSources(root)).text;
const scenarios = JSON.parse(readFileSync(join(root, "packages/xinzhi-skill/eval/scenarios.json"), "utf8"));
const results = scenarios.map(scenario => {
  const missing = scenario.mustMention.filter(phrase => !built.includes(phrase));
  return { id: scenario.id, pass: missing.length === 0, missing };
});
const failed = results.filter(result => !result.pass).length;
process.stdout.write(`${JSON.stringify({ schemaVersion: "xinzhi-skill-scenario-eval-v1", parser: "static-coverage", scenarios: results.length, passed: results.length - failed, failed, results }, null, 2)}\n`);
if (failed > 0) process.exitCode = 1;

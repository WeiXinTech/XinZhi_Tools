import { readFileSync } from "node:fs";

/** Product identifiers for the two independently versioned local tools. */
export type XinzhiProduct = "cli" | "skill";

export interface SemverParts {
  major: number;
  minor: number;
  patch: number;
  prerelease: string[];
}

const SEMVER_RE = /^v?(\d+)\.(\d+)\.(\d+)(?:-([0-9A-Za-z.-]+))?(?:\+[0-9A-Za-z.-]+)?$/u;

export function parseSemver(value: string): SemverParts | null {
  const match = SEMVER_RE.exec(value.trim());
  if (!match) return null;
  return {
    major: Number(match[1]),
    minor: Number(match[2]),
    patch: Number(match[3]),
    prerelease: match[4] ? match[4].split(".") : [],
  };
}

/** Semantic-version precedence; returns null when either side is not a SemVer. */
export function compareSemver(left: string, right: string): number | null {
  const a = parseSemver(left);
  const b = parseSemver(right);
  if (!a || !b) return null;
  for (const key of ["major", "minor", "patch"] as const) {
    if (a[key] !== b[key]) return a[key] > b[key] ? 1 : -1;
  }
  if (a.prerelease.length === 0 && b.prerelease.length === 0) return 0;
  if (a.prerelease.length === 0) return 1;
  if (b.prerelease.length === 0) return -1;
  const length = Math.max(a.prerelease.length, b.prerelease.length);
  for (let index = 0; index < length; index += 1) {
    const x = a.prerelease[index];
    const y = b.prerelease[index];
    if (x === undefined) return -1;
    if (y === undefined) return 1;
    if (x === y) continue;
    const numericX = /^\d+$/u.test(x);
    const numericY = /^\d+$/u.test(y);
    if (numericX && numericY) return Number(x) > Number(y) ? 1 : -1;
    if (numericX) return -1;
    if (numericY) return 1;
    return x > y ? 1 : -1;
  }
  return 0;
}

/** True only when both values are valid SemVer and `current` is below `minimum`. */
export function isVersionBelow(current: string | null | undefined, minimum: string | null | undefined): boolean {
  if (!current || !minimum) return false;
  return compareSemver(current, minimum) === -1;
}

/** True when both values are valid SemVer and `current` is strictly older than `latest`. */
export function isVersionOlderThan(current: string | null | undefined, latest: string | null | undefined): boolean {
  if (!current || !latest) return false;
  return compareSemver(current, latest) === -1;
}

/** CLI package SemVer. Read from the package manifest that ships with the build. */
export function cliVersion(): string {
  try {
    const value = JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8")) as { version?: string };
    return typeof value.version === "string" && value.version ? value.version : "0.0.0";
  } catch {
    return "0.0.0";
  }
}

/** Parse `version` from a SKILL.md frontmatter block. */
export function skillVersionFromText(text: string): string | undefined {
  const frontmatter = /^---\r?\n([\s\S]*?)\r?\n---/u.exec(text);
  if (!frontmatter) return undefined;
  const match = /^version:\s*["']?([^\s"'#]+)["']?\s*$/mu.exec(frontmatter[1] ?? "");
  return match?.[1];
}

/** Bundled Skill SemVer (the SKILL.md copied with the CLI package). */
export function bundledSkillVersion(): string {
  try {
    return skillVersionFromText(readFileSync(new URL("../SKILL.md", import.meta.url), "utf8")) ?? "0.0.0";
  } catch {
    return "0.0.0";
  }
}

export function readSkillFile(path: string): { text: string; version: string | undefined } | undefined {
  try {
    const text = readFileSync(path, "utf8");
    return { text, version: skillVersionFromText(text) };
  } catch {
    return undefined;
  }
}

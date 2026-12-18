import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { createServer } from "node:http";
import { spawn } from "node:child_process";
import { mkdtempSync, readFileSync, writeFileSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import {
  XiezuoClient, checkVersions, compareSemver, isVersionBelow, cliVersion, bundledSkillVersion,
  skillVersionFromText, downloadVerifiedFile, verifyDownloadedBytes, fetchNpmManifest,
  fetchGithubReleaseManifest, OFFICIAL_NPM_REGISTRY, loadVersionCache, detectInstallSource, isGitCheckoutInstall,
  loadArtifactFingerprints,
} from "../src/index.ts";

const repoRoot = fileURLToPath(new URL("../../..", import.meta.url));
const cli = fileURLToPath(new URL("../src/cli.ts", import.meta.url));
const tsconfig = fileURLToPath(new URL("../tsconfig.json", import.meta.url));
const sha256 = value => createHash("sha256").update(value).digest("hex");

function capabilitiesWith(localTools) {
  return {
    schemaVersion: "collaboration-capabilities-v1", commandSchemaVersion: "collaboration-command-v1",
    schemaUrl: "/schema", schemaDigest: "0".repeat(64), writebackGuide: {
      version: "2026-12-17.1", summary: "s", content: "guide", fieldHints: { task: { input: "", process: "", output: "" }, step: { input: "", process: "", output: "" } },
      lifecycleHints: { start: "", update: "", complete: "" },
    }, actions: [], limits: {}, localTools,
  };
}

function localTools(overrides = {}) {
  const skillText = overrides.skillText ?? "---\nname: xinzhi\nversion: 0.2.0\n---\nnew skill\n";
  const cliBytes = Buffer.from("fake-cli-tarball");
  return {
    schemaVersion: "collaboration-local-tools-v1", source: "platform",
    releases: {
      cli: { product: "cli", latest: "0.2.0", minimumCompatible: "0.1.0",
        files: [{ name: "xinzhi-cli-0.2.0.tgz", url: "/collaboration/local-tools/xinzhi-cli-0.2.0.tgz",
          sha256: sha256(cliBytes), size: cliBytes.byteLength }] },
      skill: { product: "skill", latest: "0.2.0", minimumCompatible: "0.1.0",
        files: [{ name: "xinzhi-SKILL.md", url: "/collaboration/local-tools/xinzhi-SKILL.md",
          sha256: overrides.skillSha ?? sha256(skillText), size: overrides.skillSize ?? Buffer.byteLength(skillText) }] },
    },
  };
}

test("CLI and Skill versions are independent and semver comparison is safe", () => {
  assert.equal(cliVersion(), "0.1.2");
  assert.equal(bundledSkillVersion(), "0.1.2");
  assert.equal(skillVersionFromText("---\nname: xinzhi\nversion: 1.2.3\n---\n"), "1.2.3");
  assert.equal(skillVersionFromText("no frontmatter"), undefined);
  assert.equal(compareSemver("0.1.0", "0.1.0"), 0);
  assert.equal(compareSemver("0.1.0", "0.2.0"), -1);
  assert.equal(compareSemver("0.2.0", "0.1.0"), 1);
  assert.equal(compareSemver("1.0.0", "1.0.0-beta.1"), 1);
  assert.equal(compareSemver("not-a-version", "1.0.0"), null);
  assert.equal(isVersionBelow("0.0.9", "0.1.0"), true);
  assert.equal(isVersionBelow("0.1.0", "0.1.0"), false);
  assert.equal(isVersionBelow("bogus", "0.1.0"), false, "invalid versions must not be treated as too old");
});

test("a source checkout is detected as git install (developer-managed, never auto-overwritten)", () => {
  const previous = process.env.XINZHI_INSTALL_SOURCE;
  const previousHome = process.env.XINZHI_CLI_HOME;
  delete process.env.XINZHI_INSTALL_SOURCE;
  process.env.XINZHI_CLI_HOME = mkdtempSync(join(tmpdir(), "xinzhi-git-install-"));
  try {
    assert.equal(isGitCheckoutInstall(), true, "tests run from the repository checkout");
    assert.equal(detectInstallSource(), "git");
    process.env.XINZHI_INSTALL_SOURCE = "npm";
    assert.equal(detectInstallSource(), "npm");
  } finally {
    if (previous === undefined) delete process.env.XINZHI_INSTALL_SOURCE; else process.env.XINZHI_INSTALL_SOURCE = previous;
    if (previousHome === undefined) delete process.env.XINZHI_CLI_HOME; else process.env.XINZHI_CLI_HOME = previousHome;
  }
});

test("requests always carry the CLI version and optionally the Skill version", async () => {
  let seen;
  const fetchImpl = async (input, init) => {
    seen = init.headers;
    return new Response(JSON.stringify(capabilitiesWith(undefined)), { status: 200, headers: { "content-type": "application/json" } });
  };
  const client = new XiezuoClient({ apiBase: "http://collab.test/api/collaboration/v1", accessToken: "t", fetch: fetchImpl,
    cliVersion: "1.2.3", skillVersion: "2.0.0" });
  await client.capabilities();
  assert.equal(seen["x-xinzhi-cli-version"], "1.2.3");
  assert.equal(seen["x-xinzhi-skill-version"], "2.0.0");

  const legacy = new XiezuoClient({ apiBase: "http://collab.test/api/collaboration/v1", accessToken: "t", fetch: fetchImpl });
  await legacy.capabilities();
  assert.equal(seen["x-xinzhi-cli-version"], "0.1.2");
  assert.equal(seen["x-xinzhi-skill-version"], undefined, "Skill version is optional");
});

test("platform version check uses a 24h cache, tolerates outage with stale/unknown, and never throws", async () => {
  const previousHome = process.env.XINZHI_CLI_HOME;
  process.env.XINZHI_CLI_HOME = mkdtempSync(join(tmpdir(), "xinzhi-version-cache-"));
  try {
    const apiBase = "http://collab.test/api/collaboration/v1";
    const now = Date.UTC(2026, 11, 18, 0, 0, 0);
    let calls = 0;
    const fetchImpl = async () => { calls += 1; return new Response(JSON.stringify(capabilitiesWith(localTools())), { status: 200 }); };

    const first = await checkVersions({ source: "platform", apiBase, fetch: fetchImpl, now, cliCurrent: "0.1.0", skillCurrent: "0.1.0" });
    assert.equal(first.ok, true);
    assert.equal(first.networkAttempted, true);
    assert.equal(first.usedCache, false);
    assert.equal(calls, 1);
    assert.equal(first.products.cli.state, "update-available");
    assert.equal(first.products.cli.latest, "0.2.0");
    assert.equal(first.products.cli.minimumCompatible, "0.1.0");
    assert.equal(first.products.skill.state, "update-available");
    assert.equal(loadVersionCache().entries["platform|cli|" + apiBase].latest, "0.2.0");

    const cached = await checkVersions({ source: "platform", apiBase, fetch: fetchImpl, now: now + 1000, cliCurrent: "0.1.0", skillCurrent: "0.1.0" });
    assert.equal(cached.usedCache, true);
    assert.equal(cached.networkAttempted, false);
    assert.equal(calls, 1, "24h cache means a normal check does not hit the network");

    const forced = await checkVersions({ source: "platform", apiBase, fetch: fetchImpl, now: now + 1000, force: true, cliCurrent: "0.1.0", skillCurrent: "0.1.0" });
    assert.equal(forced.usedCache, false);
    assert.equal(calls, 2, "manual check/--refresh bypasses the cache");

    const older = await checkVersions({ source: "platform", apiBase, fetch: fetchImpl, now: now + 2000, cliCurrent: "0.0.9", skillCurrent: "0.1.0" });
    assert.equal(older.products.cli.state, "upgrade-required");
    assert.equal(older.products.cli.incompatible, true);
    assert.equal(older.products.skill.state, "update-available");

    const offline = async () => { throw new Error("network down"); };
    const stale = await checkVersions({ source: "platform", apiBase, fetch: offline, now: now + 25 * 60 * 60 * 1000, force: true,
      cliCurrent: "0.1.0", skillCurrent: "0.1.0" });
    assert.equal(stale.ok, true, "an unreachable source falls back to the stale cache for display");
    assert.equal(stale.stale, true);
    assert.equal(stale.failures[0].code, "UNREACHABLE");
    assert(stale.warnings.some(message => message.includes("旧缓存")));
    assert.equal(stale.products.cli.state, "update-available", "stale cache is still clearly marked");

    process.env.XINZHI_CLI_HOME = mkdtempSync(join(tmpdir(), "xinzhi-version-empty-"));
    const unknown = await checkVersions({ source: "platform", apiBase, fetch: offline, now, cliCurrent: "0.1.0", skillCurrent: "0.1.0" });
    assert.equal(unknown.ok, false);
    assert.equal(unknown.products.cli.state, "unknown");
    assert.equal(unknown.products.cli.updateAvailable, false, "a failed source is not a needs-update signal");

    const unavailable = await checkVersions({ source: "platform", apiBase, now, cliCurrent: "0.1.0", skillCurrent: "0.1.0",
      fetch: async () => new Response("upstream unavailable", { status: 503 }) });
    assert.equal(unavailable.ok, false);
    assert.equal(unavailable.failures[0].code, "HTTP_503");
    assert.equal(unavailable.products.cli.state, "unknown", "5xx is unknown, not a needs-update signal");

    const timedOut = await checkVersions({ source: "npm", now, timeoutMs: 15, cliCurrent: "0.1.0", skillCurrent: "0.1.0",
      fetch: async (_input, init) => new Promise((_resolve, reject) => {
        init?.signal?.addEventListener("abort", () => reject(Object.assign(new Error("aborted"), { name: "AbortError" })));
      }) });
    assert.equal(timedOut.ok, false);
    assert.equal(timedOut.failures[0].code, "TIMEOUT");
    assert.equal(timedOut.products.cli.state, "unknown");
  } finally {
    if (previousHome === undefined) delete process.env.XINZHI_CLI_HOME; else process.env.XINZHI_CLI_HOME = previousHome;
  }
});

test("platform download URLs keep a deployment path prefix and equal versions are valid SemVer", async () => {
  const previousHome = process.env.XINZHI_CLI_HOME;
  process.env.XINZHI_CLI_HOME = mkdtempSync(join(tmpdir(), "xinzhi-version-subpath-"));
  try {
    const apiBase = "https://beta.example.test/aigongzuotai/api/collaboration/v1";
    const fetchImpl = async () => new Response(JSON.stringify(capabilitiesWith(localTools())), { status: 200 });
    const now = Date.UTC(2026, 11, 18, 0, 0, 0);
    const subpath = await checkVersions({ source: "platform", apiBase, fetch: fetchImpl, now, force: true,
      cliCurrent: "0.1.0", skillCurrent: "0.1.0" });
    assert.equal(subpath.products.cli.files[0].url,
      "https://beta.example.test/aigongzuotai/collaboration/local-tools/xinzhi-cli-0.2.0.tgz");
    assert.equal(subpath.products.skill.files[0].url,
      "https://beta.example.test/aigongzuotai/collaboration/local-tools/xinzhi-SKILL.md");
    const same = await checkVersions({ source: "platform", apiBase, fetch: fetchImpl, now: now + 1, force: true,
      cliCurrent: "0.2.0", skillCurrent: "0.2.0" });
    assert.equal(same.products.cli.state, "current");
    assert.equal(same.products.skill.state, "current");
    assert(!same.warnings.some(message => message.includes("不是合法 SemVer")));
    const higher = await checkVersions({ source: "platform", apiBase, fetch: fetchImpl, now: now + 2, force: true,
      cliCurrent: "0.3.0", skillCurrent: "0.3.0" });
    assert.equal(higher.products.cli.state, "current", "a newer local version is not downgraded or reported as invalid");
    assert(!higher.warnings.some(message => message.includes("不是合法 SemVer")));
  } finally {
    if (previousHome === undefined) delete process.env.XINZHI_CLI_HOME; else process.env.XINZHI_CLI_HOME = previousHome;
  }
});

function npmPackument(name, latest, extra = {}) {
  return { "dist-tags": { latest }, versions: { [latest]: { dist: {
    tarball: `https://registry.npmjs.org/${encodeURIComponent(name)}/-/${name.split("/")[1]}-${latest}.tgz`,
    integrity: "sha512-abc", shasum: "deadbeef" }, xinzhi: { minimumCompatible: "0.1.0", ...extra } } } };
}

test("npm source reads only the official registry and maps xinzhi metadata", async () => {
  const seen = [];
  const fetchImpl = async input => {
    seen.push(String(input));
    const name = decodeURIComponent(new URL(input).pathname.slice(1));
    return new Response(JSON.stringify(npmPackument(name, "0.3.0")), { status: 200 });
  };
  const manifest = await fetchNpmManifest({ fetch: fetchImpl });
  assert.equal(manifest.source, "npm");
  assert.equal(manifest.releases.cli.latest, "0.3.0");
  assert.equal(manifest.releases.cli.minimumCompatible, "0.1.0");
  assert.equal(manifest.releases.cli.files[0].sha256, null);
  assert.equal(manifest.releases.cli.files[0].integrity, "sha512-abc");
  assert.equal(seen.length, 2);
  for (const url of seen) assert(url.startsWith(OFFICIAL_NPM_REGISTRY), "npm source never queries a mirror");
});

test("fallback sources are used only when explicitly configured and every failure is kept", async () => {
  const previousHome = process.env.XINZHI_CLI_HOME;
  process.env.XINZHI_CLI_HOME = mkdtempSync(join(tmpdir(), "xinzhi-fallback-"));
  try {
    const apiBase = "http://collab.test/api/collaboration/v1";
    const fetchImpl = async input => String(input).includes("registry.npmjs.org")
      ? new Response("mirror not authoritative", { status: 500 })
      : new Response(JSON.stringify(capabilitiesWith(localTools())), { status: 200 });
    const report = await checkVersions({ fallbackSources: ["npm", "platform"], apiBase, fetch: fetchImpl,
      cliCurrent: "0.1.0", skillCurrent: "0.1.0" });
    assert.deepEqual(report.requestedSources, ["npm", "platform"]);
    assert.equal(report.failures.length, 1);
    assert.equal(report.failures[0].source, "npm");
    assert.equal(report.source, "platform");
    assert.equal(report.authoritative, false);
    assert(report.warnings.some(message => message.includes("仅供参考")));
  } finally {
    if (previousHome === undefined) delete process.env.XINZHI_CLI_HOME; else process.env.XINZHI_CLI_HOME = previousHome;
  }
});

test("GitHub Release source requires an explicit repository and reads asset digests", async () => {
  const previous = process.env.XINZHI_GITHUB_REPOSITORY;
  delete process.env.XINZHI_GITHUB_REPOSITORY;
  try {
    await assert.rejects(fetchGithubReleaseManifest({ fetch: async () => { throw new Error("should not fetch"); } }),
      error => error.code === "GITHUB_REPOSITORY_NOT_CONFIGURED");
    const seen = [];
    const fetchImpl = async input => {
      seen.push(String(input));
      return new Response(JSON.stringify({ tag_name: "v0.4.0", assets: [
        { name: "xinzhi-cli-0.4.0.tgz", browser_download_url: "https://example.invalid/cli.tgz", size: 10,
          digest: "sha256:" + "b".repeat(64) },
        { name: "xinzhi-SKILL.md", browser_download_url: "https://example.invalid/SKILL.md", size: 20,
          digest: "sha256:" + "c".repeat(64) },
      ] }), { status: 200 });
    };
    const manifest = await fetchGithubReleaseManifest({ repository: "weixintech/example", fetch: fetchImpl });
    assert.equal(manifest.source, "github-release");
    assert.equal(manifest.releases.cli.latest, "0.4.0");
    assert.equal(manifest.releases.cli.files[0].sha256, "b".repeat(64));
    assert.equal(manifest.releases.cli.files[0].size, 10);
    assert.equal(manifest.releases.skill.files[0].name, "xinzhi-SKILL.md");
    assert.equal(seen.length, 1);
  } finally {
    if (previous === undefined) delete process.env.XINZHI_GITHUB_REPOSITORY; else process.env.XINZHI_GITHUB_REPOSITORY = previous;
  }
});

test("download verification checks SHA-256 and size, and refuses unverifiable sources", async () => {
  const text = "---\nname: xinzhi\nversion: 0.2.0\n---\n";
  const file = { name: "xinzhi-SKILL.md", url: "https://example.invalid/xinzhi-SKILL.md",
    sha256: sha256(text), size: Buffer.byteLength(text) };
  const downloaded = await downloadVerifiedFile(file, { fetch: async () => new Response(text) });
  try {
    assert.equal(readFileSync(downloaded.path, "utf8"), text);
    assert.equal(downloaded.sha256, sha256(text));
  } finally { downloaded.cleanup(); }
  await assert.rejects(downloadVerifiedFile({ ...file, sha256: "0".repeat(64) }, { fetch: async () => new Response(text) }),
    error => error.code === "SHA256_MISMATCH");
  await assert.rejects(downloadVerifiedFile({ ...file, size: 1 }, { fetch: async () => new Response(text) }),
    error => error.code === "SIZE_MISMATCH");
  assert.throws(() => verifyDownloadedBytes({ name: "x.tgz", sha256: null, size: null, integrity: null }, Buffer.from("x")),
    error => error.code === "NO_VERIFIABLE_HASH");
});

async function runCli(args, env) {
  const child = spawn(process.execPath, ["--import", "tsx", cli, ...args], { cwd: repoRoot,
    env: { ...process.env, XINZHI_API_BASE: "", XINZHI_ORG_ID: "", XINZHI_SKILL_FILE: "", XINZHI_SKILL_VERSION: "",
      XINZHI_INSTALL_SOURCE: "platform", TSX_TSCONFIG_PATH: tsconfig, ...env }, stdio: ["ignore", "pipe", "pipe"] });
  let stdout = "", stderr = "";
  child.stdout.on("data", chunk => { stdout += chunk; });
  child.stderr.on("data", chunk => { stderr += chunk; });
  const status = await new Promise(resolve => child.on("close", resolve));
  return { status, stdout, stderr };
}

test("CLI doctor/check read the 24h cache and upgrade --skill verifies then atomically replaces the file", async () => {
  const home = mkdtempSync(join(tmpdir(), "xinzhi-cli-version-"));
  const skillDir = join(home, "skills", "xinzhi");
  const skillPath = join(skillDir, "SKILL.md");
  const oldSkill = "---\nname: xinzhi\nversion: 0.1.0\n---\nold skill\n";
  const newSkill = "---\nname: xinzhi\nversion: 0.2.0\n---\nnew skill\n";
  const { mkdirSync } = await import("node:fs");
  mkdirSync(skillDir, { recursive: true });
  writeFileSync(skillPath, oldSkill);

  const requests = [];
  let currentTools = localTools({ skillText: newSkill });
  const server = createServer((request, response) => {
    requests.push(`${request.method} ${request.url}`);
    response.setHeader("content-type", "application/json");
    if (request.url === "/api/collaboration/v1/capabilities") response.end(JSON.stringify(capabilitiesWith(currentTools)));
    else if (request.url === "/collaboration/local-tools/xinzhi-SKILL.md") {
      response.setHeader("content-type", "text/markdown; charset=utf-8"); response.end(newSkill);
    } else { response.statusCode = 404; response.end(JSON.stringify({ error: { code: "NOT_FOUND" } })); }
  });
  await new Promise((resolve, reject) => { server.once("error", reject); server.listen(0, "127.0.0.1", resolve); });
  try {
    const port = server.address().port;
    const apiBase = `http://127.0.0.1:${port}/api/collaboration/v1`;
    writeFileSync(join(home, "config.json"), JSON.stringify({ apiBase }));
    const env = { XINZHI_CLI_HOME: home };

    const doctor = await runCli(["doctor", "--json", "--skill-file", skillPath], env);
    assert.equal(doctor.status, 0, doctor.stderr);
    const doctorBody = JSON.parse(doctor.stdout);
    assert.equal(doctorBody.source, "platform");
    assert.equal(doctorBody.networkAttempted, true);
    assert.equal(doctorBody.products.cli.state, "update-available");
    assert.equal(doctorBody.products.skill.state, "update-available");
    assert.equal(doctorBody.doctor.skill.path, skillPath);
    assert.equal(doctorBody.doctor.skill.version, "0.1.0");
    assert.equal(doctorBody.doctor.installSource, "platform");
    assert(doctorBody.products.cli.files[0].sha256);
    assert.equal(requests.filter(line => line.includes("/capabilities")).length, 1);

    const cached = await runCli(["doctor", "--json", "--skill-file", skillPath], env);
    assert.equal(cached.status, 0, cached.stderr);
    const cachedBody = JSON.parse(cached.stdout);
    assert.equal(cachedBody.usedCache, true);
    assert.equal(cachedBody.networkAttempted, false, "a fresh 24h cache avoids the network");
    assert.equal(requests.filter(line => line.includes("/capabilities")).length, 1);

    const checked = await runCli(["check", "--json", "--skill-file", skillPath], env);
    assert.equal(checked.status, 0, checked.stderr);
    assert.equal(JSON.parse(checked.stdout).networkAttempted, true, "manual check refreshes");
    assert.equal(requests.filter(line => line.includes("/capabilities")).length, 2);

    const upgraded = await runCli(["upgrade", "--skill", "--skill-file", skillPath, "--yes", "--source", "platform", "--json"], env);
    assert.equal(upgraded.status, 0, upgraded.stderr);
    const upgradedBody = JSON.parse(upgraded.stdout);
    assert.equal(upgradedBody.updated, true);
    assert.equal(upgradedBody.sha256, sha256(newSkill));
    assert.equal(readFileSync(skillPath, "utf8"), newSkill, "Skill file is atomically replaced after verification");
    const config = JSON.parse(readFileSync(join(home, "config.json"), "utf8"));
    assert.equal(config.installSource, "platform");
    assert.equal(config.skillFile, skillPath);

    // Bad hash: download must not touch the existing Skill file.
    writeFileSync(skillPath, oldSkill);
    currentTools = localTools({ skillText: newSkill, skillSha: "0".repeat(64) });
    const bad = await runCli(["upgrade", "--skill", "--skill-file", skillPath, "--yes", "--source", "platform", "--json"], env);
    assert.equal(bad.status, 1);
    assert.match(bad.stderr, /SHA256_MISMATCH|SHA-256/u);
    assert.equal(readFileSync(skillPath, "utf8"), oldSkill, "failed verification leaves the old Skill untouched");
    assert(!existsSync(join(home, "version-cache.json.tmp")), "no stray temp cache file");

    const gitRefusal = await runCli(["upgrade", "--yes", "--json"], { ...env, XINZHI_INSTALL_SOURCE: "git" });
    assert.equal(gitRefusal.status, 1);
    assert.match(gitRefusal.stderr, /GIT_INSTALL_MANUAL_UPDATE|源码\/git 安装/u);
  } finally { await new Promise(resolve => server.close(resolve)); }
});

test("a same-version artifact change is detected from the recorded fingerprint and is not a false alarm when the hash is unchanged", async () => {
  const previousHome = process.env.XINZHI_CLI_HOME;
  process.env.XINZHI_CLI_HOME = mkdtempSync(join(tmpdir(), "xinzhi-artifact-fingerprint-"));
  try {
    const apiBase = "http://collab.test/api/collaboration/v1";
    const now = Date.UTC(2026, 11, 19, 0, 0, 0);
    let tools = localTools();
    const fetchImpl = async () => new Response(JSON.stringify(capabilitiesWith(tools)), { status: 200 });

    const first = await checkVersions({ source: "platform", apiBase, fetch: fetchImpl, now, force: true,
      cliCurrent: "0.2.0", skillCurrent: "0.2.0" });
    assert.equal(first.products.cli.state, "current");
    assert.equal(first.products.cli.artifactChanged, false);
    assert.equal(first.products.cli.updateAvailable, false);
    assert(!first.warnings.some(message => message.includes("同版本制品已变")), "first observation records a baseline, not a warning");
    const recorded = loadArtifactFingerprints().products.cli;
    assert.equal(recorded.version, "0.2.0");
    assert.equal(recorded.sha256, first.products.cli.latestSha256);
    assert.equal(recorded.source, "platform");

    // Same version, same hash: never report an update or a changed artifact.
    const same = await checkVersions({ source: "platform", apiBase, fetch: fetchImpl, now: now + 1, force: true,
      cliCurrent: "0.2.0", skillCurrent: "0.2.0" });
    assert.equal(same.products.cli.state, "current");
    assert.equal(same.products.cli.artifactChanged, false);
    assert(!same.warnings.some(message => message.includes("同版本制品已变")));

    // Same version, different hash: surface the change and keep the old fingerprint as evidence.
    const changedBytes = Buffer.from("fake-cli-tarball-rebuilt");
    tools = localTools();
    tools.releases.cli.files[0].sha256 = sha256(changedBytes);
    tools.releases.cli.files[0].size = changedBytes.byteLength;
    const changed = await checkVersions({ source: "platform", apiBase, fetch: fetchImpl, now: now + 2, force: true,
      cliCurrent: "0.2.0", skillCurrent: "0.2.0" });
    assert.equal(changed.products.cli.latest, "0.2.0");
    assert.equal(changed.products.cli.current, "0.2.0");
    assert.equal(changed.products.cli.artifactChanged, true);
    assert.equal(changed.products.cli.state, "update-available");
    assert.equal(changed.products.cli.updateAvailable, true);
    assert(changed.warnings.some(message => message.includes("同版本制品已变")), "the warning names the changed same-version artifact");
    assert.equal(loadArtifactFingerprints().products.cli.sha256, recorded.sha256,
      "a differing fingerprint is not overwritten by the changed manifest");
  } finally {
    if (previousHome === undefined) delete process.env.XINZHI_CLI_HOME; else process.env.XINZHI_CLI_HOME = previousHome;
  }
});

test("CLI check warns on a same-version artifact change and upgrade re-installs instead of exiting as current", async () => {
  const home = mkdtempSync(join(tmpdir(), "xinzhi-cli-artifact-change-"));
  const skillDir = join(home, "skills", "xinzhi");
  const skillPath = join(skillDir, "SKILL.md");
  const { mkdirSync } = await import("node:fs");
  mkdirSync(skillDir, { recursive: true });
  const firstSkill = "---\nname: xinzhi\nversion: 0.2.0\n---\nfirst build\n";
  const secondSkill = "---\nname: xinzhi\nversion: 0.2.0\n---\nsecond build\n";
  writeFileSync(skillPath, firstSkill);
  let skillPayload = firstSkill;
  let currentTools = localTools({ skillText: skillPayload });
  const server = createServer((request, response) => {
    if (request.url === "/api/collaboration/v1/capabilities") {
      response.setHeader("content-type", "application/json");
      response.end(JSON.stringify(capabilitiesWith(currentTools)));
    } else if (request.url === "/collaboration/local-tools/xinzhi-SKILL.md") {
      response.setHeader("content-type", "text/markdown; charset=utf-8");
      response.end(skillPayload);
    } else {
      response.statusCode = 404;
      response.end(JSON.stringify({ error: { code: "NOT_FOUND" } }));
    }
  });
  await new Promise((resolve, reject) => { server.once("error", reject); server.listen(0, "127.0.0.1", resolve); });
  try {
    const port = server.address().port;
    const apiBase = `http://127.0.0.1:${port}/api/collaboration/v1`;
    writeFileSync(join(home, "config.json"), JSON.stringify({ apiBase }));
    const env = { XINZHI_CLI_HOME: home };

    const baseline = await runCli(["check", "--json", "--skill-file", skillPath], env);
    assert.equal(baseline.status, 0, baseline.stderr);
    const baselineBody = JSON.parse(baseline.stdout);
    assert.equal(baselineBody.products.skill.current, "0.2.0");
    assert.equal(baselineBody.products.skill.state, "current");
    assert.equal(baselineBody.products.skill.artifactChanged, false);
    assert(!baselineBody.warnings.some(message => message.includes("同版本制品已变")));

    // Same version + same hash: upgrade must still take the normal "already latest" exit.
    const alreadyCurrent = await runCli(["upgrade", "--skill", "--skill-file", skillPath, "--yes", "--json"], env);
    assert.equal(alreadyCurrent.status, 0, alreadyCurrent.stderr);
    const alreadyCurrentBody = JSON.parse(alreadyCurrent.stdout);
    assert.equal(alreadyCurrentBody.updated, false);
    assert.equal(alreadyCurrentBody.current, "0.2.0");

    skillPayload = secondSkill;
    currentTools = localTools({ skillText: skillPayload });
    const changed = await runCli(["check", "--json", "--skill-file", skillPath], env);
    assert.equal(changed.status, 0, changed.stderr);
    const changedBody = JSON.parse(changed.stdout);
    assert.equal(changedBody.products.skill.current, "0.2.0");
    assert.equal(changedBody.products.skill.latest, "0.2.0");
    assert.equal(changedBody.products.skill.state, "update-available");
    assert.equal(changedBody.products.skill.artifactChanged, true);
    assert(changedBody.warnings.some(message => message.includes("同版本制品已变")));

    // The old code returned early for state=current; a changed artifact must proceed to download+verify.
    const upgraded = await runCli(["upgrade", "--skill", "--skill-file", skillPath, "--yes", "--json"], env);
    assert.equal(upgraded.status, 0, upgraded.stderr);
    const upgradedBody = JSON.parse(upgraded.stdout);
    assert.equal(upgradedBody.updated, true);
    assert.equal(upgradedBody.sha256, sha256(secondSkill));
    assert.equal(readFileSync(skillPath, "utf8"), secondSkill);

    const settled = await runCli(["check", "--json", "--skill-file", skillPath], env);
    assert.equal(settled.status, 0, settled.stderr);
    const settledBody = JSON.parse(settled.stdout);
    assert.equal(settledBody.products.skill.state, "current");
    assert.equal(settledBody.products.skill.artifactChanged, false);
    assert(!settledBody.warnings.some(message => message.includes("同版本制品已变")));
  } finally { await new Promise(resolve => server.close(resolve)); }
});

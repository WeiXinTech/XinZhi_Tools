import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { createServer } from "node:http";
import { spawn } from "node:child_process";
import { existsSync, mkdtempSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import {
  sameVersionHashConflicts, describeHashConflicts, readReleasedArtifacts, recordPublishedArtifacts,
} from "../../../opensource/scripts/release-guard.mjs";

const repoRoot = fileURLToPath(new URL("../../..", import.meta.url));
const hasAigRoot = existsSync(join(repoRoot, "..", "packages/contracts/src/collaboration-local-tools-files.ts"));
const verifyScript = fileURLToPath(new URL("../../../opensource/scripts/verify-release-surfaces.mjs", import.meta.url));
const buildScript = fileURLToPath(new URL("../../../opensource/scripts/build-release-artifacts.mjs", import.meta.url));
const sha256 = (value) => createHash("sha256").update(value).digest("hex");

test("released-artifacts ledger rejects a same-version different hash and accepts same hash or a new version", () => {
  const ledger = { schemaVersion: 1, versions: {
    "0.1.1": [{ channel: "site", files: [{ name: "xinzhi-cli-0.1.1.tgz", sha256: "a".repeat(64), size: 10 }] }],
  } };
  assert.equal(sameVersionHashConflicts(ledger, "0.1.1", [{ name: "xinzhi-cli-0.1.1.tgz", sha256: "a".repeat(64) }]).length, 0);
  const conflicts = sameVersionHashConflicts(ledger, "0.1.1", [{ name: "xinzhi-cli-0.1.1.tgz", sha256: "b".repeat(64) }]);
  assert.equal(conflicts.length, 1);
  assert.deepEqual(conflicts[0].known.map((item) => item.channel), ["site"]);
  const messages = describeHashConflicts("0.1.1", conflicts).join("\n");
  assert.match(messages, /bump 版本/u);
  assert.match(messages, /同一版本只能对应同一制品/u);
  assert.equal(sameVersionHashConflicts(ledger, "0.1.2", [{ name: "xinzhi-cli-0.1.2.tgz", sha256: "b".repeat(64) }]).length, 0);

  const actual = readReleasedArtifacts(repoRoot);
  assert.equal(actual.versions["0.1.1"][0].files[0].sha256,
    "4d61ed7851a04005762accdaf3861c36a33d5709635957295cd0d3e29302a28c");
  assert.equal(actual.versions["0.1.0"].length, 2, "both the site and GitHub Release fingerprints of 0.1.0 stay auditable");
});

test("recordPublishedArtifacts appends only new verified fingerprints to the ledger", () => {
  const root = mkdtempSync(join(tmpdir(), "xinzhi-released-ledger-"));
  mkdirSync(join(root, "opensource/scripts"), { recursive: true });
  const ledgerPath = join(root, "opensource/scripts/released-artifacts.json");
  writeFileSync(ledgerPath, JSON.stringify({ schemaVersion: 1, versions: {} }));
  const files = [{ name: "xinzhi-cli-9.9.9.tgz", sha256: "c".repeat(64), size: 3 }];
  recordPublishedArtifacts(root, { version: "9.9.9", channel: "site+github-release", files, observedAt: "2026-12-19T00:00:00.000Z" });
  recordPublishedArtifacts(root, { version: "9.9.9", channel: "site+github-release", files, observedAt: "2026-12-19T00:00:00.000Z" });
  const ledger = JSON.parse(readFileSync(ledgerPath, "utf8"));
  assert.equal(ledger.versions["9.9.9"].length, 1, "recording the same verified fingerprint twice is idempotent");
  assert.deepEqual(ledger.versions["9.9.9"][0].files, files);
});

function runNode(script, args) {
  return new Promise((resolve) => {
    const child = spawn(process.execPath, [script, ...args], { cwd: repoRoot, stdio: ["ignore", "pipe", "pipe"] });
    let stdout = "", stderr = "";
    child.stdout.on("data", (chunk) => { stdout += chunk; });
    child.stderr.on("data", (chunk) => { stderr += chunk; });
    child.on("close", (status) => resolve({ status, stdout, stderr }));
  });
}

test("verify-release-surfaces checks capabilities, site bytes, GitHub assets and the manifest agree", async () => {
  const version = "9.9.9";
  const cliBytes = Buffer.from("fake-cli-tarball-9.9.9");
  const skillText = "---\nname: xinzhi\nversion: 9.9.9\n---\n";
  const manifest = { schemaVersion: 1, version, files: [
    { name: `xinzhi-cli-${version}.tgz`, sha256: sha256(cliBytes), size: cliBytes.byteLength },
    { name: "xinzhi-SKILL.md", sha256: sha256(skillText), size: Buffer.byteLength(skillText) },
  ] };
  let siteCliBytes = cliBytes;
  let baseUrl = "";
  const server = createServer((request, response) => {
    const url = new URL(request.url, baseUrl);
    if (url.pathname === "/aigongzuotai/api/collaboration/v1/capabilities") {
      response.setHeader("content-type", "application/json");
      response.end(JSON.stringify({ localTools: { releases: {
        cli: { latest: version, minimumCompatible: version, files: [{ name: `xinzhi-cli-${version}.tgz`,
          url: `/collaboration/local-tools/xinzhi-cli-${version}.tgz`, sha256: sha256(cliBytes), size: cliBytes.byteLength }] },
        skill: { latest: version, minimumCompatible: version, files: [{ name: "xinzhi-SKILL.md",
          url: "/collaboration/local-tools/xinzhi-SKILL.md", sha256: sha256(skillText), size: Buffer.byteLength(skillText) }] },
      } } }));
    } else if (url.pathname === `/aigongzuotai/collaboration/local-tools/xinzhi-cli-${version}.tgz`) {
      response.end(siteCliBytes);
    } else if (url.pathname === "/aigongzuotai/collaboration/local-tools/xinzhi-SKILL.md") {
      response.end(skillText);
    } else if (url.pathname === `/repos/WeiXinTech/XinZhi_Tools/releases/tags/v${version}`) {
      response.setHeader("content-type", "application/json");
      response.end(JSON.stringify({ tag_name: `v${version}`, assets: [
        { name: `xinzhi-cli-${version}.tgz`, size: cliBytes.byteLength, digest: `sha256:${sha256(cliBytes)}`,
          browser_download_url: `${baseUrl}/github-assets/xinzhi-cli-${version}.tgz` },
        { name: "xinzhi-SKILL.md", size: Buffer.byteLength(skillText), digest: `sha256:${sha256(skillText)}`,
          browser_download_url: `${baseUrl}/github-assets/xinzhi-SKILL.md` },
        { name: "release-manifest.json", size: 1, browser_download_url: `${baseUrl}/github-assets/release-manifest.json` },
      ] }));
    } else if (url.pathname === `/github-assets/xinzhi-cli-${version}.tgz`) response.end(cliBytes);
    else if (url.pathname === "/github-assets/xinzhi-SKILL.md") response.end(skillText);
    else if (url.pathname === "/github-assets/release-manifest.json") {
      response.setHeader("content-type", "application/json"); response.end(JSON.stringify(manifest));
    } else { response.statusCode = 404; response.end("not found"); }
  });
  await new Promise((resolve, reject) => { server.once("error", reject); server.listen(0, "127.0.0.1", resolve); });
  try {
    baseUrl = `http://127.0.0.1:${server.address().port}`;
    const apiBase = `${baseUrl}/aigongzuotai/api/collaboration/v1`;
    const common = ["--api-base", apiBase, "--repository", "WeiXinTech/XinZhi_Tools", "--tag", `v${version}`,
      "--github-api-base", baseUrl, "--json"];
    const localManifest = join(mkdtempSync(join(tmpdir(), "xinzhi-release-surfaces-")), "release-manifest.json");
    writeFileSync(localManifest, JSON.stringify(manifest));

    const withLocalManifest = await runNode(verifyScript, [...common, "--manifest", localManifest]);
    assert.equal(withLocalManifest.status, 0, withLocalManifest.stderr + withLocalManifest.stdout);
    const report = JSON.parse(withLocalManifest.stdout);
    assert.equal(report.ok, true);
    assert.equal(report.version, version);
    assert.equal(report.files.length, 2);
    for (const file of report.files) {
      assert.equal(file.ok, true, `${file.name} is ok`);
      for (const surface of ["capabilities", "site", "github-asset", "manifest"]) {
        assert.equal(file.surfaces[surface].sha256, file.sha256, `${file.name} ${surface}`);
      }
    }

    // No --manifest: read the manifest asset from the GitHub Release instead.
    const withGithubManifest = await runNode(verifyScript, common);
    assert.equal(withGithubManifest.status, 0, withGithubManifest.stderr + withGithubManifest.stdout);
    assert.equal(JSON.parse(withGithubManifest.stdout).ok, true);

    // Tamper the site copy: the report must fail and name the differing surface.
    siteCliBytes = Buffer.from("tampered-site-copy");
    const tampered = await runNode(verifyScript, [...common, "--manifest", localManifest]);
    assert.equal(tampered.status, 1);
    const tamperedReport = JSON.parse(tampered.stdout);
    assert.equal(tamperedReport.ok, false);
    assert(tamperedReport.errors.some((message) => message.includes("site") && message.includes(`xinzhi-cli-${version}.tgz`)));
  } finally { await new Promise((resolve) => server.close(resolve)); }
});

test("build-release-artifacts records source facts separately from the public gitHead and refuses an unverifiable gitHead", { skip: !hasAigRoot ? "requires AIGongZuoTai parent checkout" : false }, async () => {
  const outDir = mkdtempSync(join(tmpdir(), "xinzhi-release-build-"));
  const sourceArgs = ["--source-repository", "https://cnb.example.test/weixintech/XinZhi_Tools",
    "--source-commit", "1".repeat(40)];
  const built = await runNode(buildScript, [...sourceArgs, "--out-dir", outDir, "--public-commit", "2".repeat(40)]);
  assert.equal(built.status, 0, built.stderr + built.stdout);
  const manifest = JSON.parse(readFileSync(join(outDir, "release-manifest.json"), "utf8"));
  assert.equal(manifest.gitHead, "2".repeat(40));
  assert.equal(manifest.publicRepository, "https://github.com/WeiXinTech/XinZhi_Tools");
  assert.equal(manifest.sourceRepository, "https://cnb.example.test/weixintech/XinZhi_Tools");
  assert.equal(manifest.sourceCommit, "1".repeat(40));
  assert.notEqual(manifest.gitHead, manifest.sourceCommit, "the CNB commit must never pose as the public gitHead");
  assert.equal(manifest.files.length, 2);

  const missing = await runNode(buildScript, [...sourceArgs, "--out-dir", join(outDir, "missing")]);
  assert.equal(missing.status, 1);
  assert.match(missing.stderr, /gitHead/u);
  assert.equal(existsSync(join(outDir, "missing")), false, "a failed build writes nothing");
});

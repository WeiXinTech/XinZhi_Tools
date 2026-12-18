// Shared guard for the "one version == one artifact" rule (BUG-02 release side).
//
// `released-artifacts.json` records the SHA-256 of artifacts that were publicly
// available for a version (site download / GitHub Release). A rebuild of the
// same version must reproduce one of those fingerprints; changing the bytes
// requires a new version, not a silent re-release under the old one.
import { createHash } from "node:crypto";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

export const RELEASED_ARTIFACTS_PATH = "opensource/scripts/released-artifacts.json";
export const RELEASED_ARTIFACTS_SCHEMA_VERSION = 1;

export function sha256Hex(bytes) {
  return createHash("sha256").update(bytes).digest("hex");
}

export function readReleasedArtifacts(root) {
  const path = join(root, RELEASED_ARTIFACTS_PATH);
  if (!existsSync(path)) return { schemaVersion: RELEASED_ARTIFACTS_SCHEMA_VERSION, versions: {} };
  const parsed = JSON.parse(readFileSync(path, "utf8"));
  if (!parsed || typeof parsed !== "object" || !parsed.versions || typeof parsed.versions !== "object") {
    throw new Error(`已发布指纹账本格式无效：${RELEASED_ARTIFACTS_PATH}`);
  }
  return parsed;
}

/**
 * Return the same-version, different-hash conflicts for candidate files.
 * `files` is [{ name, sha256, size? }].
 */
export function sameVersionHashConflicts(ledger, version, files) {
  const records = Array.isArray(ledger?.versions?.[version]) ? ledger.versions[version] : [];
  const conflicts = [];
  for (const file of files) {
    const known = records.flatMap(record => (Array.isArray(record.files) ? record.files : [])
      .filter(item => item.name === file.name)
      .map(item => ({ channel: record.channel ?? "unknown", sha256: String(item.sha256).toLowerCase() })));
    if (known.length === 0) continue;
    const candidate = String(file.sha256 ?? "").toLowerCase();
    if (!known.some(item => item.sha256 === candidate)) {
      conflicts.push({ name: file.name, candidateSha256: candidate, known });
    }
  }
  return conflicts;
}

export function describeHashConflicts(version, conflicts) {
  return conflicts.map(conflict => {
    const known = [...new Set(conflict.known.map(item => `${item.sha256.slice(0, 12)}…（${item.channel}）`))].join("、");
    return `${conflict.name}：${version} 已发布指纹 ${known}，当前构建 ${conflict.candidateSha256.slice(0, 12)}… 不同`
      + "——同一版本只能对应同一制品，请 bump 版本后重发（不要覆盖已发布版本）";
  });
}

/** Append a successfully verified published record (used by verify-release-surfaces.mjs --record). */
export function recordPublishedArtifacts(root, { version, channel, files, observedAt }) {
  const ledger = readReleasedArtifacts(root);
  const records = Array.isArray(ledger.versions[version]) ? ledger.versions[version] : [];
  const normalized = files.map(file => ({ name: file.name, sha256: String(file.sha256).toLowerCase(), ...(file.size !== undefined ? { size: file.size } : {}) }));
  const exists = records.some(record => record.channel === channel
    && JSON.stringify(record.files) === JSON.stringify(normalized));
  if (!exists) {
    records.push({ channel, observedAt: observedAt ?? new Date().toISOString(), files: normalized });
    ledger.versions[version] = records;
    writeFileSync(join(root, RELEASED_ARTIFACTS_PATH), `${JSON.stringify(ledger, null, 2)}\n`);
  }
  return ledger;
}

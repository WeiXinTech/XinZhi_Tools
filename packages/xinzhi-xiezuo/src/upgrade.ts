import { createHash } from "node:crypto";
import { copyFileSync, mkdirSync, mkdtempSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, dirname, join } from "node:path";
import type { ReleaseFileRecord } from "./version-check.js";

export type UpgradeFetchLike = typeof fetch;

export class UpgradeError extends Error {
  constructor(readonly code: string, message: string) {
    super(message);
    this.name = "UpgradeError";
  }
}

export interface DownloadedFile {
  path: string;
  directory: string;
  name: string;
  bytes: number;
  sha256: string;
  sha512: string;
  cleanup(): void;
}

function sha512Base64(bytes: Buffer): string {
  return createHash("sha512").update(bytes).digest("base64");
}

function expectedSha512(integrity: string | null | undefined): { algorithm: string; expected: string } | undefined {
  if (!integrity) return undefined;
  const entry = integrity.split(/\s+/u)[0] ?? "";
  const dash = entry.indexOf("-");
  if (dash <= 0) return undefined;
  return { algorithm: entry.slice(0, dash), expected: entry.slice(dash + 1) };
}

/** Verify a downloaded artifact against the manifest's SHA-256 (preferred) or npm integrity. */
export function verifyDownloadedBytes(file: Pick<ReleaseFileRecord, "name" | "sha256" | "size" | "integrity">, bytes: Buffer): { sha256: string; sha512: string } {
  const sha256 = createHash("sha256").update(bytes).digest("hex");
  const sha512 = sha512Base64(bytes);
  if (file.size !== null && file.size !== undefined && bytes.byteLength !== file.size) {
    throw new UpgradeError("SIZE_MISMATCH", `下载文件大小不符：期望 ${file.size}，实际 ${bytes.byteLength}（${file.name}）`);
  }
  if (file.sha256) {
    if (sha256 !== file.sha256.toLowerCase()) {
      throw new UpgradeError("SHA256_MISMATCH", `下载文件 SHA-256 校验失败（${file.name}）：期望 ${file.sha256}，实际 ${sha256}`);
    }
    return { sha256, sha512 };
  }
  const integrity = expectedSha512(file.integrity);
  if (integrity) {
    if (integrity.algorithm !== "sha512") {
      throw new UpgradeError("UNSUPPORTED_INTEGRITY", `不支持的校验算法：${integrity.algorithm}（${file.name}）`);
    }
    if (integrity.expected !== sha512) {
      throw new UpgradeError("INTEGRITY_MISMATCH", `下载文件 npm integrity 校验失败（${file.name}）`);
    }
    return { sha256, sha512 };
  }
  throw new UpgradeError("NO_VERIFIABLE_HASH", `来源没有提供可校验的 SHA-256 或 integrity，拒绝写入：${file.name}`);
}

async function fetchBytes(url: string, fetchImpl: UpgradeFetchLike, timeoutMs: number): Promise<Buffer> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetchImpl(url, { signal: controller.signal, headers: { accept: "*/*" } });
    if (!response.ok) throw new UpgradeError(`HTTP_${response.status}`, `下载失败：HTTP ${response.status}（${url}）`);
    return Buffer.from(await response.arrayBuffer());
  } catch (error) {
    if (error instanceof UpgradeError) throw error;
    const name = error instanceof Error ? error.name : "";
    if (name === "AbortError" || name === "TimeoutError") throw new UpgradeError("DOWNLOAD_TIMEOUT", `下载超时：${url}`);
    throw new UpgradeError("DOWNLOAD_FAILED", `下载失败：${error instanceof Error ? error.message : String(error)}（${url}）`);
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Download a release file into a private temp directory and verify it.
 * Nothing is written to the final destination; the caller decides whether to apply.
 */
export async function downloadVerifiedFile(file: ReleaseFileRecord,
  options: { fetch?: UpgradeFetchLike; timeoutMs?: number } = {}): Promise<DownloadedFile> {
  if (!file.url) throw new UpgradeError("FILE_URL_MISSING", `清单缺少文件下载地址：${file.name}`);
  const directory = mkdtempSync(join(tmpdir(), "xinzhi-upgrade-"));
  try {
    const bytes = await fetchBytes(file.url, options.fetch ?? fetch, options.timeoutMs ?? 60_000);
    const { sha256 } = verifyDownloadedBytes(file, bytes);
    const path = join(directory, basename(file.name) || "download.bin");
    writeFileSync(path, bytes, { mode: 0o600 });
    return { path, directory, name: file.name, bytes: bytes.byteLength, sha256, sha512: sha512Base64(bytes),
      cleanup: () => { try { rmSync(directory, { recursive: true, force: true }); } catch { /* best effort */ } } };
  } catch (error) {
    try { rmSync(directory, { recursive: true, force: true }); } catch { /* best effort */ }
    throw error;
  }
}

/** Replace one file atomically inside its own directory (write temp, then rename). */
export function replaceFileAtomically(targetPath: string, downloaded: DownloadedFile): { path: string; bytes: number; sha256: string } {
  const directory = dirname(targetPath);
  mkdirSync(directory, { recursive: true });
  const temporary = join(directory, `.${basename(targetPath)}.xinzhi-${process.pid}-${Date.now()}.tmp`);
  try {
    copyFileSync(downloaded.path, temporary);
    renameSync(temporary, targetPath);
    return { path: targetPath, bytes: statSync(targetPath).size, sha256: downloaded.sha256 };
  } catch (error) {
    try { rmSync(temporary, { force: true }); } catch { /* best effort */ }
    throw new UpgradeError("WRITE_FAILED", `写入失败：${error instanceof Error ? error.message : String(error)}（${targetPath}）`);
  }
}

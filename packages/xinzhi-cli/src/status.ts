import type { AvailableStatusView, CollaborationObjectView, CollaborationStatusSemantic } from "./contracts.js";
import { XinzhiXiezuoError } from "./errors.js";

type StatusDefaults = CollaborationObjectView["defaults"] | undefined | null;

const fallbackStatuses = ["WAITING", "IN_PROGRESS", "BLOCKED", "COMPLETED", "CANCELLED"];

const semanticToCode: Record<string, string> = {
  waiting: "WAITING", running: "IN_PROGRESS", blocked: "BLOCKED", awaiting_confirmation: "AWAITING_CONFIRMATION",
  waiting_external: "WAITING_EXTERNAL", cancelled: "CANCELLED", completed: "COMPLETED",
  done: "COMPLETED", queued: "WAITING", closed: "CLOSED", skipped: "SKIPPED", superseded: "SUPERSEDED",
};

const codeToSemantic: Record<string, CollaborationStatusSemantic> = {
  WAITING: "queued", IN_PROGRESS: "running", BLOCKED: "blocked", AWAITING_CONFIRMATION: "awaiting_confirmation",
  WAITING_EXTERNAL: "waiting_external", COMPLETED: "done", CANCELLED: "cancelled", CLOSED: "closed",
  SKIPPED: "skipped", SUPERSEDED: "superseded",
};

const knownSemantics = new Set(["done", "running", "blocked", "awaiting_confirmation", "waiting_external", "queued",
  "closed", "cancelled", "skipped", "superseded", "custom", "unknown"]);

const semanticCountNames: Record<string, string> = {
  done: "完成", running: "进行中", blocked: "阻塞", awaiting_confirmation: "待确认", waiting_external: "等外部",
  queued: "待开始", closed: "已结束", cancelled: "已取消", skipped: "已跳过", superseded: "已替代",
};

const standardLabels: Record<string, string> = {
  WAITING: "待开始", IN_PROGRESS: "进行中", BLOCKED: "阻塞", COMPLETED: "执行完成", CANCELLED: "已取消",
  AWAITING_CONFIRMATION: "待确认", WAITING_EXTERNAL: "等外部", CLOSED: "已结束", SKIPPED: "已跳过", SUPERSEDED: "已替代",
};

function semanticForCode(code: string, defaults: StatusDefaults): CollaborationStatusSemantic {
  const rawSemantic = defaults?.statusSemantics?.[code];
  if (rawSemantic) {
    const mapped = rawSemantic === "completed" ? "done" : rawSemantic === "waiting" ? "queued" : rawSemantic;
    if (knownSemantics.has(mapped)) return mapped as CollaborationStatusSemantic;
  }
  return codeToSemantic[code] ?? (code.trim() ? "custom" : "unknown");
}

function normalizedCode(code: string, defaults: StatusDefaults): string {
  if (codeToSemantic[code]) return code;
  const semantic = defaults?.statusSemantics?.[code];
  return semantic && semanticToCode[semantic] ? semanticToCode[semantic] : `CUSTOM:${code}`;
}

export function availableStatusesFor(defaults: StatusDefaults): AvailableStatusView[] {
  const codes = Array.isArray(defaults?.statuses) && defaults.statuses.length
    ? defaults.statuses.filter((code): code is string => typeof code === "string" && code.length > 0)
    : fallbackStatuses;
  return codes.map(code => {
    const statusCode = normalizedCode(code, defaults);
    const semantic = semanticForCode(code, defaults);
    const label = defaults?.statusNames?.[code] ?? defaults?.statusNames?.[statusCode]
      ?? standardLabels[statusCode] ?? standardLabels[code] ?? code;
    return { code, statusCode, semantic, label };
  });
}

export function presentStatus(status: string | null, defaults: StatusDefaults): {
  statusRaw: string | null;
  statusCode: string | null;
  semantic: CollaborationStatusSemantic;
  statusLabel: string | null;
  availableStatuses: AvailableStatusView[];
} {
  const availableStatuses = availableStatusesFor(defaults);
  if (status === null || status === "") {
    return { statusRaw: null, statusCode: null, semantic: "unknown", statusLabel: null, availableStatuses };
  }
  const known = availableStatuses.find(item => item.code === status || item.statusCode === status);
  const statusCode = known?.statusCode ?? normalizedCode(status, defaults);
  const semantic = known?.semantic ?? semanticForCode(status, defaults);
  const statusLabel = defaults?.statusNames?.[status] ?? defaults?.statusNames?.[statusCode]
    ?? known?.label ?? standardLabels[statusCode] ?? standardLabels[status] ?? status;
  return { statusRaw: status, statusCode, semantic, statusLabel, availableStatuses };
}

/** Resolve an explicit available status code, or a semantic name such as running/completed/cancelled. */
export function resolveAvailableStatus(defaults: StatusDefaults, wanted: string): AvailableStatusView {
  const choices = availableStatusesFor(defaults);
  const direct = choices.find(item => item.code === wanted);
  if (direct) return direct;
  const alias = wanted === "completed" ? "done" : wanted === "waiting" ? "queued"
    : wanted === "in_progress" ? "running" : wanted;
  const matched = choices.find(item => item.semantic === wanted || item.semantic === alias);
  if (matched) return matched;
  throw new XinzhiXiezuoError("STATUS_SEMANTIC_UNAVAILABLE",
    `当前步骤没有状态码或语义“${wanted}”。可用状态：${choices.map(item => `${item.code}(${item.semantic})`).join("、") || "无"}`);
}

export function semanticLabel(semantic: string): string {
  return semanticCountNames[semantic] ?? semantic;
}

import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { XiezuoClient, newOperationIdentity } from "./client.js";
import { XinzhiXiezuoError } from "./errors.js";

export type ReadOptionValue = string | boolean;
export type ReadOptions = Record<string, ReadOptionValue>;

const WORKFLOW_REPORT_SECTIONS = ["COSTS", "COMPLETIONS", "DRIVERS", "CONTRIBUTIONS", "QUALITY", "INTERACTIONS", "ISSUES", "RESOURCES", "SAMPLES", "INSTANCES", "INSTANCE_STEPS", "INSTANCE_EVENTS"] as const;
const REPORT_GRANULARITIES = ["DAY", "WEEK", "MONTH", "QUARTER", "YEAR"] as const;
const REPORT_SORTS = ["RECENT", "LONGEST_ATTEMPT", "LONGEST_ACCEPTANCE_WAIT", "HUMAN_INTERVENTIONS", "REPORTED_INTERVENTIONS", "REWORK_ATTEMPTS"] as const;
const REPORT_REQUEST_SCHEMA = "collaboration-workflow-report-request-v1";
const DEFAULT_REPORT_TIMEZONE = "Asia/Singapore";
const DEFAULT_REPORT_GRANULARITY = "MONTH";
const MAX_REPORT_WINDOW_DAYS = 3660;
const MAX_ALL_PAGES = 500;

function option(opts: ReadOptions, name: string): string | undefined {
  const value = opts[name];
  return typeof value === "string" ? value : undefined;
}
function flag(opts: ReadOptions, name: string): boolean {
  return opts[name] === true || opts[name] === "true";
}
function record(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : {};
}
function nonEmptyString(value: unknown): string | undefined {
  return typeof value === "string" && value.length > 0 ? value : undefined;
}
function readInputFile(path: string, label: string): string {
  try { return path === "-" ? readFileSync(0, "utf8") : readFileSync(path, "utf8"); }
  catch (error) { throw new XinzhiXiezuoError("FILE_UNREADABLE", `无法读取${label}：${path}`, { cause: error }); }
}
function requireId(value: string | undefined, label: string): string {
  const trimmed = value?.trim();
  if (!trimmed) throw new XinzhiXiezuoError("ARGUMENT_ERROR", `缺少${label}。`);
  return trimmed;
}
function parseLimit(opts: ReadOptions): number | undefined {
  const raw = option(opts, "limit");
  if (raw === undefined) return undefined;
  const value = raw.trim();
  if (!/^[1-9][0-9]{0,2}$/u.test(value) || Number(value) > 200) {
    throw new XinzhiXiezuoError("ARGUMENT_ERROR", "--limit 必须是 1–200 的整数。");
  }
  return Number(value);
}
function optionalCursor(opts: ReadOptions): string | undefined {
  const raw = option(opts, "cursor");
  if (raw === undefined) return undefined;
  if (!raw.trim()) throw new XinzhiXiezuoError("ARGUMENT_ERROR", "--cursor 不能为空。");
  return raw;
}
function nextCursorOf(page: Record<string, unknown>): string | undefined {
  return typeof page.nextCursor === "string" && page.nextCursor.length ? page.nextCursor : undefined;
}

interface CollectedPages {
  first: Record<string, unknown>;
  items: unknown[];
  pages: number;
  complete: boolean;
  nextCursor: string | null;
  warnings: unknown[];
}

async function collectAllPages(fetchPage: (cursor: string | undefined) => Promise<Record<string, unknown>>,
  initialCursor: string | undefined, transformItems: (items: unknown[]) => unknown[] = items => items): Promise<CollectedPages> {
  let cursor = initialCursor;
  let first: Record<string, unknown> | undefined;
  const items: unknown[] = [];
  let pages = 0;
  let complete = false;
  let pendingCursor: string | null = null;
  while (pages < MAX_ALL_PAGES) {
    const page = await fetchPage(cursor);
    if (!first) first = page;
    pages++;
    const rawItems = Array.isArray(page.items) ? page.items as unknown[] : [];
    items.push(...transformItems(rawItems));
    const next = nextCursorOf(page);
    if (!next) { complete = true; pendingCursor = null; cursor = undefined; break; }
    cursor = next;
    pendingCursor = next;
  }
  if (!first) throw new XinzhiXiezuoError("INVALID_RESPONSE", "服务端未返回分页数据。");
  const warnings: unknown[] = [];
  if (!complete) {
    warnings.push(...(Array.isArray(first.warnings) ? first.warnings as unknown[] : []),
      `已达到 --all 的 ${MAX_ALL_PAGES} 页上限，结果仍不完整；请缩小范围后从 nextCursor 续读。`);
  } else if (Array.isArray(first.warnings)) {
    warnings.push(...first.warnings as unknown[]);
  }
  return { first, items, pages, complete, nextCursor: complete ? null : pendingCursor, warnings };
}

function applyAllPages(base: Record<string, unknown>, collected: CollectedPages): Record<string, unknown> {
  const output: Record<string, unknown> = {
    ...base,
    items: collected.items,
    nextCursor: collected.nextCursor,
    pages: collected.pages,
    pagination: { pages: collected.pages, complete: collected.complete, nextCursor: collected.nextCursor, maxPages: MAX_ALL_PAGES },
  };
  if (collected.warnings.length) output.warnings = collected.warnings;
  return output;
}

// ---------------------------------------------------------------------------
// Directory: tasks list / templates list
// ---------------------------------------------------------------------------

export interface DirectoryFilterOptions {
  role: "TASK" | "TEMPLATE";
  management: "active" | "archived" | "all";
}

/** Client-side narrowing on top of the server's directory page. */
export function filterDirectoryItems(items: unknown[], options: DirectoryFilterOptions): unknown[] {
  return items.filter(item => {
    if (!item || typeof item !== "object" || Array.isArray(item)) return false;
    const row = item as Record<string, unknown>;
    const archived = row.archived === true;
    if (options.management === "active" && archived) return false;
    if (options.management === "archived" && !archived) return false;
    if (options.role === "TASK") {
      if (row.independentTask !== true) return false;
      if (row.ownerObjectId !== null) return false;
    }
    return true;
  });
}

interface DirectoryScope {
  query: Record<string, string>;
  scopeEcho: Record<string, unknown>;
  management: DirectoryFilterOptions["management"];
  all: boolean;
  cursor: string | undefined;
}

function directoryScope(opts: ReadOptions, role: "TASK" | "TEMPLATE"): DirectoryScope {
  const archived = flag(opts, "archived");
  const includeArchived = flag(opts, "include-archived");
  if (archived && includeArchived) throw new XinzhiXiezuoError("ARGUMENT_ERROR", "--archived 与 --include-archived 只能选一个。");
  const management: DirectoryFilterOptions["management"] = archived ? "archived" : includeArchived ? "all" : "active";
  const queryText = option(opts, "query") ?? "";
  const templateRaw = option(opts, "template");
  if (role === "TEMPLATE" && templateRaw !== undefined) {
    throw new XinzhiXiezuoError("ARGUMENT_ERROR", "--template 只用于 tasks list；templates list 列出的是模板本身。");
  }
  const templateId = role === "TASK" && templateRaw !== undefined ? requireId(templateRaw, "--template 模板 objectId") : undefined;
  const limit = parseLimit(opts);
  const cursor = optionalCursor(opts);
  const query: Record<string, string> = { role, management };
  if (queryText) query.query = queryText;
  if (templateId) query.templateId = templateId;
  if (limit !== undefined) query.limit = String(limit);
  if (cursor) query.cursor = cursor;
  return {
    query, management, all: flag(opts, "all"), cursor,
    scopeEcho: { role, management, query: queryText, templateId: templateId ?? null,
      includeArchived: management === "all", archivedOnly: management === "archived", rootOnly: role === "TASK" },
  };
}

export async function listDirectoryCommand(client: XiezuoClient, opts: ReadOptions,
  role: "TASK" | "TEMPLATE"): Promise<Record<string, unknown>> {
  const scope = directoryScope(opts, role);
  const fetchPage = async (cursor: string | undefined): Promise<Record<string, unknown>> => {
    const query: Record<string, string> = { ...scope.query };
    if (cursor) query.cursor = cursor; else delete query.cursor;
    return client.apiRequest<Record<string, unknown>>("/workflow-directory", { query });
  };
  const transform = (items: unknown[]) => filterDirectoryItems(items, { role, management: scope.management });
  if (!scope.all) {
    const page = await fetchPage(scope.cursor);
    const items = transform(Array.isArray(page.items) ? page.items as unknown[] : []);
    return { ...page, items, scopeEcho: scope.scopeEcho };
  }
  const collected = await collectAllPages(fetchPage, scope.cursor, transform);
  return applyAllPages({ ...collected.first, scopeEcho: { ...scope.scopeEcho, all: true } }, collected);
}

// ---------------------------------------------------------------------------
// tasks show / tasks inspect
// ---------------------------------------------------------------------------

export async function taskShowCommand(client: XiezuoClient, taskIdInput: string): Promise<Record<string, unknown>> {
  const taskId = requireId(taskIdInput, "任务 objectId");
  const [object, workflow] = await Promise.all([
    client.getObject(taskId),
    client.getWorkflow(taskId, { limit: 200 }),
  ]);
  const workflowRecord = record(workflow);
  const adoption = record(workflowRecord.adoption);
  const hasAdoption = Object.keys(adoption).length > 0;
  const templateVersionLabel = (hasAdoption && typeof adoption.templateVersionLabel === "string" ? adoption.templateVersionLabel : undefined)
    ?? (typeof workflowRecord.templateVersionLabel === "string" ? workflowRecord.templateVersionLabel : null);
  const warnings: string[] = [];
  let roundsSummary: Record<string, unknown> | null = null;
  let roundsCompletedAt: string | null = null;
  try {
    const raw = await client.apiRequest<Record<string, unknown>>(`/objects/${encodeURIComponent(taskId)}/workflow-rounds`, { query: {} });
    const rawRounds = Array.isArray(raw.rounds) ? raw.rounds as unknown[] : [];
    const rounds = rawRounds.map(round => {
      const row = record(round);
      const verdict = record(row.verdict);
      return { roundId: row.roundId ?? null, ordinal: typeof row.ordinal === "number" ? row.ordinal : null,
        completedAt: typeof row.completedAt === "string" ? row.completedAt : null,
        workflowRevision: typeof row.workflowRevision === "string" ? row.workflowRevision : null,
        verdictState: typeof verdict.state === "string" ? verdict.state : null,
        decision: typeof verdict.decision === "string" ? verdict.decision : null,
        decidedAt: typeof verdict.decidedAt === "string" ? verdict.decidedAt : null };
    });
    const ordered = [...rounds].sort((left, right) => (right.ordinal ?? -1) - (left.ordinal ?? -1));
    const latest = ordered[0] ?? null;
    roundsCompletedAt = latest?.completedAt ?? null;
    roundsSummary = { count: rounds.length, capturedAt: typeof raw.capturedAt === "string" ? raw.capturedAt : null,
      latest, items: rounds };
  } catch (error) {
    const code = error instanceof XinzhiXiezuoError ? error.code : "ERROR";
    const message = error instanceof Error ? error.message : String(error);
    warnings.push(`workflow-rounds 读取失败（${code}）：${message}`);
  }
  const { body: _body, ...objectMetadata } = object as unknown as Record<string, unknown>;
  const metadata = record(objectMetadata);
  const createdAt = typeof metadata.createdAt === "string" ? metadata.createdAt : null;
  const updatedAt = typeof metadata.updatedAt === "string" ? metadata.updatedAt : null;
  const completedAt = roundsCompletedAt ?? (typeof metadata.completedAt === "string" ? metadata.completedAt : null);
  const root = record(workflowRecord.root);
  const workflowSummary: Record<string, unknown> = {
    revision: workflowRecord.revision ?? null,
    version: workflowRecord.version ?? null,
    role: workflowRecord.role ?? null,
    independentTask: workflowRecord.independentTask ?? null,
    rootContentRevision: root.contentRevision ?? null,
    adoption: hasAdoption ? adoption : null,
  };
  if (workflowRecord.templatePublication !== undefined) workflowSummary.templatePublication = workflowRecord.templatePublication;
  return {
    taskId,
    name: typeof object.name === "string" ? object.name : String(metadata.name ?? ""),
    object: objectMetadata,
    workflow: workflowSummary,
    adoption: hasAdoption ? adoption : null,
    templateVersionLabel,
    workflowVersion: typeof workflow.version === "number" ? workflow.version : null,
    workflowRevision: typeof workflow.revision === "string" ? workflow.revision : null,
    createdAt,
    updatedAt,
    completedAt,
    rounds: roundsSummary,
    warnings,
  };
}

// ---------------------------------------------------------------------------
// tasks intelligence / steps
// ---------------------------------------------------------------------------

export async function taskIntelligenceCommand(client: XiezuoClient, opts: ReadOptions,
  taskIdInput: string): Promise<Record<string, unknown>> {
  const taskId = requireId(taskIdInput, "任务 objectId");
  const steps = flag(opts, "steps");
  const requestedRevision = option(opts, "workflow-revision") ?? option(opts, "revision");
  const explicitRevision = requestedRevision === undefined ? undefined : requireId(requestedRevision, "--workflow-revision");
  const filterNames = ["query", "status-code", "status", "unregistered", "work-package", "leaf-only", "limit", "cursor", "all"];
  if (!steps && filterNames.some(name => opts[name] !== undefined)) {
    throw new XinzhiXiezuoError("ARGUMENT_ERROR",
      "--query/--status-code/--unregistered/--work-package/--leaf-only/--limit/--cursor/--all 只能与 --steps 一起使用。");
  }
  let queryText: string | undefined;
  let statusCode: string | undefined;
  let unregistered = false;
  let workPackageId: string | undefined;
  let leafOnly = false;
  let limit: number | undefined;
  let cursor: string | undefined;
  let all = false;
  if (steps) {
    queryText = option(opts, "query");
    const statusCodeRaw = option(opts, "status-code") ?? option(opts, "status");
    statusCode = statusCodeRaw === undefined ? undefined : statusCodeRaw.trim();
    if (statusCode !== undefined && !statusCode) throw new XinzhiXiezuoError("ARGUMENT_ERROR", "--status-code 不能为空。");
    unregistered = flag(opts, "unregistered");
    if (statusCode !== undefined && unregistered) {
      throw new XinzhiXiezuoError("ARGUMENT_ERROR", "--status-code 与 --unregistered 只能选一个。");
    }
    const workPackageRaw = option(opts, "work-package");
    workPackageId = workPackageRaw === undefined ? undefined : requireId(workPackageRaw, "--work-package 工作包 objectId");
    leafOnly = flag(opts, "leaf-only");
    limit = parseLimit(opts);
    if (limit !== undefined && limit > 100) {
      throw new XinzhiXiezuoError("ARGUMENT_ERROR", "tasks intelligence --steps 的 --limit 必须是 1–100 的整数。");
    }
    cursor = optionalCursor(opts);
    all = flag(opts, "all");
  }
  let workflowRevision: string | null | undefined = explicitRevision;
  if (workflowRevision === undefined) {
    try {
      workflowRevision = nonEmptyString(record(await client.getWorkflow(taskId)).revision);
      if (!workflowRevision) throw new XinzhiXiezuoError("INVALID_RESPONSE", "workflow 响应缺少 revision。");
    } catch (error) {
      if (error instanceof XinzhiXiezuoError && error.code === "WORKFLOW_NOT_DEFINED") workflowRevision = null;
      else throw error;
    }
  }
  const view = await client.getTaskWorkflowIntelligence({ objectId: taskId, workflowRevision: workflowRevision ?? null });
  const scopeEcho: Record<string, unknown> = {
    objectId: taskId, workflowRevision: workflowRevision ?? null, requestedWorkflowRevision: explicitRevision ?? null, steps,
  };
  if (!steps) return { ...view, scopeEcho };
  const overview = record(view.overview);
  const snapshotToken = nonEmptyString(overview.snapshotToken);
  if (!snapshotToken) {
    throw new XinzhiXiezuoError("INVALID_RESPONSE", "任务流程智能响应缺少 overview.snapshotToken，无法读取步骤明细。");
  }
  const filters = {
    objectId: taskId, workflowRevision: workflowRevision ?? null, snapshotToken,
    ...(queryText !== undefined ? { query: queryText } : {}),
    ...(statusCode !== undefined ? { statusCode } : {}),
    ...(unregistered ? { unregistered: true } : {}),
    ...(workPackageId !== undefined ? { workPackageId } : {}),
    ...(leafOnly ? { leafOnly: true } : {}),
    ...(limit !== undefined ? { limit } : {}),
  };
  const fetchPage = (pageCursor: string | undefined) => client.getTaskWorkflowIntelligenceSteps({
    ...filters, ...(pageCursor ? { cursor: pageCursor } : {}),
  });
  let stepPage: Record<string, unknown>;
  if (!all) stepPage = await fetchPage(cursor);
  else {
    const collected = await collectAllPages(fetchPage, cursor);
    stepPage = applyAllPages(collected.first, collected);
  }
  return { ...view, stepPage, scopeEcho: { ...scopeEcho, query: queryText ?? null, statusCode: statusCode ?? null,
    unregistered, workPackageId: workPackageId ?? null, leafOnly, limit: limit ?? null, cursor: cursor ?? null, all } };
}

// ---------------------------------------------------------------------------
// task step timings (state-audit derived)
// ---------------------------------------------------------------------------

export async function taskTimingsCommand(client: XiezuoClient, opts: ReadOptions,
  rootIdInput: string): Promise<Record<string, unknown>> {
  const rootObjectId = requireId(rootIdInput, "任务根 objectId");
  const query: Record<string, string | number> = {};
  const workflowRevisionRaw = option(opts, "workflow-revision") ?? option(opts, "revision");
  const workflowRevision = workflowRevisionRaw === undefined ? undefined : requireId(workflowRevisionRaw, "--workflow-revision");
  if (workflowRevision !== undefined) query.workflowRevision = workflowRevision;
  const limit = parseLimit(opts);
  if (limit !== undefined) query.limit = limit;
  const cursor = optionalCursor(opts);
  if (cursor) query.cursor = cursor;
  const all = flag(opts, "all");
  const scopeEcho: Record<string, unknown> = { rootObjectId, workflowRevision: workflowRevision ?? null,
    limit: limit ?? null, cursor: cursor ?? null, all };
  const fetchPage = async (pageCursor: string | undefined): Promise<Record<string, unknown>> => {
    const pageQuery = { ...query };
    if (pageCursor) pageQuery.cursor = pageCursor; else delete pageQuery.cursor;
    return client.getWorkflowStepTimings(rootObjectId, pageQuery);
  };
  if (!all) return { ...(await fetchPage(cursor)), scopeEcho };
  const collected = await collectAllPages(fetchPage, cursor);
  return applyAllPages({ ...collected.first, scopeEcho }, collected);
}

// ---------------------------------------------------------------------------
// reports
// ---------------------------------------------------------------------------

const REPORT_ID_SAFE = /^[A-Za-z0-9_:.@/-]{1,160}$/u;

function normalizeEnumFlag(raw: string | undefined, name: string, allowed: readonly string[], normalizeCase = true): string | undefined {
  if (raw === undefined) return undefined;
  const trimmed = raw.trim();
  if (!trimmed) throw new XinzhiXiezuoError("ARGUMENT_ERROR", `--${name} 不能为空；可选：${allowed.join("、")}。`);
  const normalized = normalizeCase ? trimmed.toUpperCase() : trimmed;
  if (!allowed.includes(normalized)) {
    throw new XinzhiXiezuoError("ARGUMENT_ERROR", `--${name} 只支持：${allowed.join("、")}；收到 ${raw}。`);
  }
  return normalized;
}

function reportTime(value: string, name: string): number {
  const trimmed = value.trim();
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?(?:Z|[+-](?:[01]\d|2[0-3]):[0-5]\d)$/u.test(trimmed)) {
    throw new XinzhiXiezuoError("ARGUMENT_ERROR", `${name} 需要带时区偏移的 ISO 时间（如 2026-01-01T00:00:00+08:00）。`);
  }
  const millis = Date.parse(trimmed);
  if (!Number.isFinite(millis)) throw new XinzhiXiezuoError("ARGUMENT_ERROR", `${name} 不是有效时间：${value}`);
  return millis;
}

/** Build the exact POST /workflow-reports request envelope from --file and/or quick flags. */
export function buildReportCreateEnvelope(opts: ReadOptions): Record<string, unknown> {
  const filePath = option(opts, "file");
  let fileBody: Record<string, unknown> = {};
  if (filePath !== undefined) {
    const trimmedPath = filePath.trim();
    if (!trimmedPath) throw new XinzhiXiezuoError("ARGUMENT_ERROR", "--file 需要 JSON 文件路径或 -（stdin）。");
    const text = readInputFile(trimmedPath, "报告请求文件");
    let parsed: unknown;
    try { parsed = JSON.parse(text); }
    catch (error) { throw new XinzhiXiezuoError("INVALID_WORKFLOW_INPUT", `报告请求文件不是有效 JSON：${trimmedPath}`, { cause: error }); }
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      throw new XinzhiXiezuoError("INVALID_WORKFLOW_INPUT", "报告请求文件必须是 JSON 对象。");
    }
    fileBody = parsed as Record<string, unknown>;
  }
  for (const key of Object.keys(fileBody)) {
    if (!["schemaVersion", "operationId", "idempotencyKey", "query"].includes(key)) {
      throw new XinzhiXiezuoError("ARGUMENT_ERROR", `报告请求文件只接受 schemaVersion、operationId、idempotencyKey、query；发现未知字段：${key}。`);
    }
  }
  if (fileBody.schemaVersion !== undefined && fileBody.schemaVersion !== REPORT_REQUEST_SCHEMA) {
    throw new XinzhiXiezuoError("ARGUMENT_ERROR", `报告请求文件的 schemaVersion 必须是 ${REPORT_REQUEST_SCHEMA}。`);
  }
  if (fileBody.query !== undefined && (fileBody.query === null || typeof fileBody.query !== "object" || Array.isArray(fileBody.query))) {
    throw new XinzhiXiezuoError("INVALID_WORKFLOW_INPUT", "报告请求文件的 query 必须是 JSON 对象。");
  }
  const query: Record<string, unknown> = { ...(fileBody.query as Record<string, unknown> | undefined ?? {}) };

  const taskRaw = option(opts, "task");
  const templateRaw = option(opts, "template");
  const taskId = taskRaw !== undefined ? requireId(taskRaw, "--task 任务 objectId") : undefined;
  const templateId = templateRaw !== undefined ? requireId(templateRaw, "--template 模板 objectId") : undefined;
  if (taskId) {
    if (query.rootScopeToken !== undefined || query.rootObjectIds !== undefined) {
      throw new XinzhiXiezuoError("ARGUMENT_ERROR", "--task 不能与请求文件里的 query.rootScopeToken 或 query.rootObjectIds 同时使用；请只保留一种范围写法。");
    }
    // A single task is an exact root scope. Supplying rootScopeToken together
    // with rootObjectIds is rejected by the public contract, and a directory
    // token covers the whole directory page rather than this one task.
    query.rootObjectIds = [taskId];
  }
  if (templateId) {
    if (query.templateIds !== undefined || query.templateMode !== undefined || query.withoutTemplate !== undefined) {
      throw new XinzhiXiezuoError("ARGUMENT_ERROR", "--template 不能与请求文件里的 query.templateIds、templateMode 或 withoutTemplate 同时使用。");
    }
    if (query.templateRevision !== undefined && typeof query.templateId === "string" && query.templateId !== templateId) {
      throw new XinzhiXiezuoError("ARGUMENT_ERROR", "--template 与请求文件里的 query.templateRevision 所属模板不一致；请同时更新 templateRevision 或改用 --file。");
    }
    query.templateId = templateId;
  }

  const fromFlag = option(opts, "from");
  const toFlag = option(opts, "to");
  const timezoneFlag = option(opts, "timezone");
  const granularityFlag = option(opts, "granularity");
  const analysisPeriodAll = query.analysisPeriod === "all";
  if (analysisPeriodAll && (fromFlag !== undefined || toFlag !== undefined)) {
    throw new XinzhiXiezuoError("ARGUMENT_ERROR", "query.analysisPeriod=all 不接受 from/to；请不要同时传入 --from 或 --to。");
  }
  if (analysisPeriodAll) {
    delete query.from;
    delete query.to;
  } else {
    const fromValue = fromFlag ?? (typeof query.from === "string" ? query.from : undefined);
    const toValue = toFlag ?? (typeof query.to === "string" ? query.to : undefined);
    if (!fromValue || !toValue) {
      const missing = [fromValue ? undefined : "--from", toValue ? undefined : "--to"].filter(Boolean).join("、");
      throw new XinzhiXiezuoError("ARGUMENT_ERROR",
        `缺少 ${missing}。快捷创建报告需要明确的时间窗口：请传入 --from 与 --to（带时区偏移的 ISO 时间，如 2026-01-01T00:00:00+08:00），或在 --file 的 query 中提供 from/to；要求 from 早于 to 且跨度不超过 ${MAX_REPORT_WINDOW_DAYS} 天。`);
    }
    const fromMs = reportTime(fromValue, "--from");
    const toMs = reportTime(toValue, "--to");
    if (fromMs >= toMs) throw new XinzhiXiezuoError("ARGUMENT_ERROR", "报告时间窗口无效：--from 必须早于 --to。");
    if (toMs - fromMs > MAX_REPORT_WINDOW_DAYS * 86_400_000) {
      throw new XinzhiXiezuoError("ARGUMENT_ERROR", `报告时间窗口过长：--from 到 --to 不能超过 ${MAX_REPORT_WINDOW_DAYS} 天。`);
    }
    query.from = fromValue.trim();
    query.to = toValue.trim();
  }

  const timezone = timezoneFlag !== undefined ? timezoneFlag.trim() : (typeof query.timezone === "string" ? query.timezone : DEFAULT_REPORT_TIMEZONE);
  if (!timezone) throw new XinzhiXiezuoError("ARGUMENT_ERROR", "--timezone 不能为空；默认 Asia/Singapore。");
  try { new Intl.DateTimeFormat("en", { timeZone: timezone }).format(); }
  catch { throw new XinzhiXiezuoError("ARGUMENT_ERROR", `无效的 --timezone：${timezone}；请使用 IANA 时区名（如 Asia/Singapore）。`); }
  query.timezone = timezone;
  const granularity = granularityFlag !== undefined
    ? normalizeEnumFlag(granularityFlag, "granularity", REPORT_GRANULARITIES)
    : (typeof query.granularity === "string"
      ? normalizeEnumFlag(query.granularity, "granularity", REPORT_GRANULARITIES)
      : DEFAULT_REPORT_GRANULARITY);
  query.granularity = granularity;

  const operationIdFlag = option(opts, "operation-id");
  let operationIdFlagValue: string | undefined;
  if (operationIdFlag !== undefined) {
    operationIdFlagValue = operationIdFlag.trim();
    if (!operationIdFlagValue) throw new XinzhiXiezuoError("ARGUMENT_ERROR", "--operation-id 不能为空。");
    if (!REPORT_ID_SAFE.test(operationIdFlagValue)) {
      throw new XinzhiXiezuoError("ARGUMENT_ERROR", "--operation-id 需为 1–160 位字母、数字或 _ : . @ / - 字符。");
    }
  }
  const fileOperationId = fileBody.operationId;
  const fileIdempotencyKey = fileBody.idempotencyKey;
  if (fileOperationId !== undefined && (typeof fileOperationId !== "string" || !fileOperationId.trim())) {
    throw new XinzhiXiezuoError("ARGUMENT_ERROR", "报告请求文件的 operationId 必须是非空字符串。");
  }
  if (fileIdempotencyKey !== undefined && (typeof fileIdempotencyKey !== "string" || !fileIdempotencyKey.trim())) {
    throw new XinzhiXiezuoError("ARGUMENT_ERROR", "报告请求文件的 idempotencyKey 必须是非空字符串。");
  }
  let operationId: string;
  let idempotencyKey: string;
  if (operationIdFlagValue) {
    operationId = operationIdFlagValue;
    idempotencyKey = operationIdFlagValue;
  } else if (typeof fileOperationId === "string") {
    operationId = fileOperationId;
    idempotencyKey = typeof fileIdempotencyKey === "string" ? fileIdempotencyKey : fileOperationId;
  } else if (typeof fileIdempotencyKey === "string") {
    operationId = newOperationIdentity().operationId;
    idempotencyKey = fileIdempotencyKey;
  } else {
    const identity = newOperationIdentity();
    operationId = identity.operationId;
    idempotencyKey = identity.idempotencyKey;
  }
  return { schemaVersion: REPORT_REQUEST_SCHEMA, operationId, idempotencyKey, query };
}

export async function reportsCreateCommand(client: XiezuoClient, opts: ReadOptions): Promise<Record<string, unknown>> {
  const envelope = buildReportCreateEnvelope(opts);
  const operationId = String(envelope.operationId);
  try {
    return await client.apiRequest<Record<string, unknown>>("/workflow-reports", { method: "POST", body: envelope });
  } catch (error) {
    if (error instanceof XinzhiXiezuoError) {
      if (error.code === "NETWORK_UNKNOWN") {
        throw new XinzhiXiezuoError(error.code,
          `报告创建结果未知（未收到确定回执）；请先查询原操作：xinzhi-cli xiezuo reports operation ${operationId}，或保留原参数重试（operationId=${operationId}，幂等）。`,
          { cause: error, status: error.status, details: error.details, requestId: error.requestId, operationId: error.operationId ?? operationId });
      }
      if (!error.operationId) {
        throw new XinzhiXiezuoError(error.code, `${error.message}（operationId=${operationId}）`,
          { cause: error, status: error.status, details: error.details, requestId: error.requestId, operationId });
      }
    }
    throw error;
  }
}

export async function reportsOperationCommand(client: XiezuoClient, operationIdInput: string): Promise<Record<string, unknown>> {
  const operationId = requireId(operationIdInput, "报告 operationId");
  return client.apiRequest<Record<string, unknown>>(`/workflow-report-operations/${encodeURIComponent(operationId)}`);
}

export async function reportsShowCommand(client: XiezuoClient, reportIdInput: string): Promise<Record<string, unknown>> {
  const reportId = requireId(reportIdInput, "报告 reportId");
  return client.apiRequest<Record<string, unknown>>(`/workflow-reports/${encodeURIComponent(reportId)}`);
}

export async function reportsDetailsCommand(client: XiezuoClient, opts: ReadOptions, reportIdInput: string): Promise<Record<string, unknown>> {
  const reportId = requireId(reportIdInput, "报告 reportId");
  const sectionRaw = option(opts, "section");
  if (sectionRaw === undefined) {
    throw new XinzhiXiezuoError("ARGUMENT_ERROR", `缺少 --section；可选：${WORKFLOW_REPORT_SECTIONS.join("、")}。`);
  }
  const section = normalizeEnumFlag(sectionRaw, "section", WORKFLOW_REPORT_SECTIONS);
  const query: Record<string, string | number> = { section: section as string };
  const limit = parseLimit(opts);
  if (limit !== undefined) query.limit = limit;
  const cursor = optionalCursor(opts);
  if (cursor) query.cursor = cursor;
  const templateId = option(opts, "template");
  if (templateId !== undefined) query.templateId = requireId(templateId, "--template 模板 objectId");
  const rootObjectId = option(opts, "root");
  if (rootObjectId !== undefined) query.rootObjectId = requireId(rootObjectId, "--root 任务根 objectId");
  const currency = option(opts, "currency");
  if (currency !== undefined) {
    const normalized = currency.trim().toUpperCase();
    if (!/^[A-Z]{3}$/u.test(normalized)) throw new XinzhiXiezuoError("ARGUMENT_ERROR", "--currency 需要 3 位大写货币代码（如 CNY）。");
    query.currency = normalized;
  }
  const sort = normalizeEnumFlag(option(opts, "sort"), "sort", REPORT_SORTS);
  if (sort !== undefined) query.sort = sort;
  return client.apiRequest<Record<string, unknown>>(`/workflow-reports/${encodeURIComponent(reportId)}/details`, { query });
}

export async function reportsExportCommand(client: XiezuoClient, opts: ReadOptions, reportIdInput: string): Promise<Record<string, unknown>> {
  const reportId = requireId(reportIdInput, "报告 reportId");
  const formatRaw = option(opts, "format");
  if (formatRaw === undefined) throw new XinzhiXiezuoError("ARGUMENT_ERROR", "缺少 --format；可选 csv 或 json。");
  const format = normalizeEnumFlag(formatRaw, "format", ["CSV", "JSON"] as const);
  const outputRaw = option(opts, "output");
  if (outputRaw === undefined) throw new XinzhiXiezuoError("ARGUMENT_ERROR", "缺少 --output <文件路径>；导出内容只写入文件，不回显到终端。");
  const output = outputRaw.trim();
  if (!output) throw new XinzhiXiezuoError("ARGUMENT_ERROR", "--output 需要文件路径；导出正文不会输出到终端。");
  if (output === "-") throw new XinzhiXiezuoError("ARGUMENT_ERROR", "--output 需要文件路径；导出正文不会输出到终端。");
  const section = normalizeEnumFlag(option(opts, "section"), "section", WORKFLOW_REPORT_SECTIONS);
  if (format === "CSV" && !section) {
    throw new XinzhiXiezuoError("ARGUMENT_ERROR", `导出 CSV 需要 --section <分区>；可选：${WORKFLOW_REPORT_SECTIONS.join("、")}。`);
  }
  const target = resolve(output);
  if (existsSync(target)) {
    throw new XinzhiXiezuoError("FILE_EXISTS", `目标文件已存在：${target}。不会覆盖已有文件，请另选 --output 路径。`);
  }
  if (!existsSync(dirname(target))) {
    throw new XinzhiXiezuoError("OUTPUT_DIRECTORY_MISSING", `目标目录不存在：${dirname(target)}。请先创建目录或另选 --output 路径。`);
  }
  const result = await client.apiText(`/workflow-reports/${encodeURIComponent(reportId)}/export`, {
    query: { format, ...(section ? { section } : {}) },
  });
  try { writeFileSync(target, result.bytes, { flag: "wx" }); }
  catch (error) {
    const code = (error as NodeJS.ErrnoException | undefined)?.code;
    if (code === "EEXIST") {
      throw new XinzhiXiezuoError("FILE_EXISTS", `目标文件已存在：${target}。不会覆盖已有文件，请另选 --output 路径。`, { cause: error });
    }
    throw new XinzhiXiezuoError("FILE_WRITE_FAILED", `无法写入导出文件：${target}（${error instanceof Error ? error.message : String(error)}）。`, { cause: error });
  }
  return {
    reportId, format, section: section ?? null, output: target,
    bytes: result.bytes.byteLength,
    ...(result.contentType ? { contentType: result.contentType } : {}),
    ...(result.captureId ? { captureId: result.captureId } : {}),
  };
}

// ---------------------------------------------------------------------------
// rounds / records / history
// ---------------------------------------------------------------------------

export async function roundsCommand(client: XiezuoClient, rootIdInput: string): Promise<Record<string, unknown>> {
  const rootObjectId = requireId(rootIdInput, "任务根 objectId");
  const page = await client.apiRequest<Record<string, unknown>>(`/objects/${encodeURIComponent(rootObjectId)}/workflow-rounds`, { query: {} });
  return { ...page, scopeEcho: { rootObjectId } };
}

export async function recordsCommand(client: XiezuoClient, opts: ReadOptions, rootIdInput: string): Promise<Record<string, unknown>> {
  const rootObjectId = requireId(rootIdInput, "任务根 objectId");
  const query: Record<string, string | number> = {};
  const typesRaw = option(opts, "types");
  let types: string[] | null = null;
  if (typesRaw !== undefined) {
    const parsed = [...new Set(typesRaw.split(",").map(item => item.trim()).filter(Boolean))];
    if (!parsed.length) throw new XinzhiXiezuoError("ARGUMENT_ERROR", "--types 需要逗号分隔的记录类型（如 deliverable,objection）。");
    types = parsed;
    query.types = parsed.join(",");
  }
  const history = flag(opts, "history");
  if (history) query.history = "true";
  const limit = parseLimit(opts);
  if (limit !== undefined) query.limit = limit;
  const cursor = optionalCursor(opts);
  if (cursor) query.cursor = cursor;
  const all = flag(opts, "all");
  const scopeEcho: Record<string, unknown> = { rootObjectId, types, history, limit: limit ?? null, cursor: cursor ?? null, all };
  const fetchPage = async (pageCursor: string | undefined): Promise<Record<string, unknown>> => {
    const pageQuery = { ...query };
    if (pageCursor) pageQuery.cursor = pageCursor; else delete pageQuery.cursor;
    return client.apiRequest<Record<string, unknown>>(`/objects/${encodeURIComponent(rootObjectId)}/workflow-records`, { query: pageQuery });
  };
  if (!all) {
    const page = await fetchPage(cursor);
    return { ...page, scopeEcho };
  }
  const collected = await collectAllPages(fetchPage, cursor);
  return applyAllPages({ ...collected.first, scopeEcho }, collected);
}

export async function historyCommand(client: XiezuoClient, opts: ReadOptions, rootIdInput: string): Promise<Record<string, unknown>> {
  const rootObjectId = requireId(rootIdInput, "任务根 objectId");
  const scopeRaw = option(opts, "scope");
  const scope = scopeRaw === undefined ? "object" : scopeRaw.trim();
  if (scope !== "object" && scope !== "descendants") {
    throw new XinzhiXiezuoError("ARGUMENT_ERROR", "--scope 只支持 object 或 descendants。");
  }
  const query: Record<string, string | number> = { scope };
  const limit = parseLimit(opts);
  if (limit !== undefined) query.limit = limit;
  const cursor = optionalCursor(opts);
  if (cursor) query.cursor = cursor;
  const all = flag(opts, "all");
  const scopeEcho: Record<string, unknown> = { rootObjectId, scope, limit: limit ?? null, cursor: cursor ?? null, all };
  const fetchPage = async (pageCursor: string | undefined): Promise<Record<string, unknown>> => {
    const pageQuery = { ...query };
    if (pageCursor) pageQuery.cursor = pageCursor; else delete pageQuery.cursor;
    return client.apiRequest<Record<string, unknown>>(`/objects/${encodeURIComponent(rootObjectId)}/history`, { query: pageQuery });
  };
  if (!all) {
    const page = await fetchPage(cursor);
    return { ...page, scopeEcho };
  }
  const collected = await collectAllPages(fetchPage, cursor);
  return applyAllPages({ ...collected.first, scopeEcho }, collected);
}

/** Template versions come from existing object history; this is a read shortcut, not a new store. */
export async function templateVersionsCommand(client: XiezuoClient, opts: ReadOptions, templateIdInput: string): Promise<Record<string, unknown>> {
  const templateObjectId = requireId(templateIdInput, "模板 objectId");
  const limit = parseLimit(opts);
  const cursor = optionalCursor(opts);
  const all = flag(opts, "all");
  const query: Record<string, string | number> = { scope: "object", order: "newest" };
  if (limit !== undefined) query.limit = limit;
  const fetchPage = async (pageCursor: string | undefined): Promise<Record<string, unknown>> => {
    const pageQuery = { ...query };
    if (pageCursor) pageQuery.cursor = pageCursor; else delete pageQuery.cursor;
    return client.apiRequest<Record<string, unknown>>(`/objects/${encodeURIComponent(templateObjectId)}/history`, { query: pageQuery });
  };
  let scannedItems: unknown[]; let coverage: Record<string, unknown> | undefined; let nextCursor: string | undefined;
  if (all) {
    const collected = await collectAllPages(fetchPage, cursor);
    scannedItems = collected.items as unknown[];
    coverage = { ...record(collected.first.coverage), complete: collected.complete };
    nextCursor = collected.nextCursor ?? undefined;
  } else {
    const page = await fetchPage(cursor);
    scannedItems = Array.isArray(page.items) ? page.items as unknown[] : [];
    coverage = record(page.coverage);
    nextCursor = nextCursorOf(page);
  }
  const versions = scannedItems.flatMap(item => {
    const row = record(item), doc = record(row.document);
    if (row.kind !== "CONTROL" || doc.type !== "workflow-definition") return [];
    const publication = record(doc.templatePublication);
    const note = typeof doc.templatePublicationNote === "string" ? doc.templatePublicationNote : null;
    return [{
      workflowVersion: typeof doc.workflowVersion === "number" ? doc.workflowVersion : null,
      workflowRevision: nonEmptyString(doc.workflowRevision) ?? nonEmptyString(row.id) ?? null,
      number: nonEmptyString(publication.number) ?? null,
      createdAt: nonEmptyString(row.createdAt) ?? null,
      createdBy: nonEmptyString(row.createdBy) ?? null,
      createdByDisplayName: nonEmptyString(row.createdByDisplayName) ?? null,
      note,
      hasNote: Boolean(note && note.trim()),
    }];
  }).sort((left, right) => (right.workflowVersion ?? -1) - (left.workflowVersion ?? -1));
  return { schemaVersion: "xinzhi-template-versions-v1", templateObjectId, versions, scannedHistoryItems: scannedItems.length,
    ...(coverage ? { coverage } : {}), ...(nextCursor ? { nextCursor } : {}),
    scopeEcho: { templateObjectId, source: "object history workflow-definition revisions",
      limit: limit ?? null, cursor: cursor ?? null, all, scannedHistoryItems: scannedItems.length } };
}

export async function timelineCommand(client: XiezuoClient, opts: ReadOptions, rootIdInput: string): Promise<Record<string, unknown>> {
  const rootObjectId = requireId(rootIdInput, "任务根 objectId");
  const query: Record<string, string | number> = {};
  const workflowRevisionRaw = option(opts, "workflow-revision") ?? option(opts, "revision");
  const workflowRevision = workflowRevisionRaw === undefined ? undefined : requireId(workflowRevisionRaw, "--workflow-revision");
  if (workflowRevision !== undefined) query.workflowRevision = workflowRevision;
  const fromRaw = option(opts, "from");
  const toRaw = option(opts, "to");
  const fromMs = fromRaw === undefined ? undefined : reportTime(fromRaw, "--from");
  const toMs = toRaw === undefined ? undefined : reportTime(toRaw, "--to");
  if (fromRaw !== undefined) query.from = fromRaw.trim();
  if (toRaw !== undefined) query.to = toRaw.trim();
  if (fromMs !== undefined && toMs !== undefined && fromMs > toMs) {
    throw new XinzhiXiezuoError("ARGUMENT_ERROR", "--from 不能晚于 --to；时间窗口含首尾边界，可以相等。");
  }
  const typesRaw = option(opts, "types");
  let types: string[] | null = null;
  if (typesRaw !== undefined) {
    types = [...new Set(typesRaw.split(",").map(value => value.trim()).filter(Boolean))];
    if (!types.length) throw new XinzhiXiezuoError("ARGUMENT_ERROR", "--types 需要逗号分隔的事件类型（如 PROGRESS,LIFECYCLE,COMPLETION_ROUND）。");
    query.types = types.join(",");
  }
  const limit = parseLimit(opts);
  if (limit !== undefined && limit > 100) {
    throw new XinzhiXiezuoError("ARGUMENT_ERROR", "timeline --limit 必须是 1–100 的整数。");
  }
  if (limit !== undefined) query.limit = limit;
  const cursor = optionalCursor(opts);
  if (cursor) query.cursor = cursor;
  const all = flag(opts, "all");
  const scopeEcho: Record<string, unknown> = { rootObjectId, workflowRevision: workflowRevision ?? null,
    from: fromRaw?.trim() ?? null, to: toRaw?.trim() ?? null, types, limit: limit ?? null, cursor: cursor ?? null, all };
  const fetchPage = async (pageCursor: string | undefined): Promise<Record<string, unknown>> => {
    const pageQuery = { ...query };
    if (pageCursor) pageQuery.cursor = pageCursor; else delete pageQuery.cursor;
    return client.getWorkflowTimeline(rootObjectId, pageQuery);
  };
  if (!all) return { ...(await fetchPage(cursor)), scopeEcho };
  const collected = await collectAllPages(fetchPage, cursor);
  return applyAllPages({ ...collected.first, scopeEcho }, collected);
}

// ---------------------------------------------------------------------------
// concise human renderers
// ---------------------------------------------------------------------------

function humanValue(value: unknown): string {
  return value === null || value === undefined ? "-" : typeof value === "object" ? JSON.stringify(value) : String(value);
}

export function humanDirectory(payload: Record<string, unknown>): string {
  const items = Array.isArray(payload.items) ? payload.items as unknown[] : [];
  const lines = items.map(item => {
    const row = record(item);
    const object = record(row.object);
    return `${humanValue(object.objectId)}  ${humanValue(object.name)}  role=${humanValue(row.role)}  status=${humanValue(row.status)}` +
      `  workflowVersion=${humanValue(row.workflowVersion)}` +
      (row.templateVersionLabel ? `  template=${humanValue(row.templateVersionLabel)}` : "") +
      (row.archived === true ? "  [archived]" : "") +
      (row.ownerObjectId === null ? "" : `  owner=${humanValue(row.ownerObjectId)}`);
  });
  const scope = record(payload.scopeEcho);
  lines.push(`scope: role=${humanValue(scope.role)} management=${humanValue(scope.management)} query=${humanValue(scope.query)}` +
    ` templateId=${humanValue(scope.templateId)} rootOnly=${humanValue(scope.rootOnly)}`);
  if (payload.nextCursor) lines.push(`nextCursor: ${humanValue(payload.nextCursor)}`);
  if (payload.warnings) for (const warning of payload.warnings as unknown[]) lines.push(`提示：${humanValue(warning)}`);
  return `${lines.join("\n")}\n`;
}

export function humanTaskShow(payload: Record<string, unknown>): string {
  const workflow = record(payload.workflow);
  const adoption = record(payload.adoption);
  const rounds = record(payload.rounds);
  const latest = record(rounds.latest);
  const lines = [
    `${humanValue(payload.name)} (${humanValue(payload.taskId)})`,
    `workflow 版本 ${humanValue(payload.workflowVersion)} · revision ${humanValue(payload.workflowRevision)} · role ${humanValue(workflow.role)} · independentTask ${humanValue(workflow.independentTask)}`,
    `模板采用：${payload.adoption ? `template=${humanValue(record(adoption.template).objectId)} revision=${humanValue(adoption.revision)} 版本标签=${humanValue(payload.templateVersionLabel)} effectiveFrom=${humanValue(adoption.effectiveFrom)}` : "无"}`,
    `创建 ${humanValue(payload.createdAt)} · 更新 ${humanValue(payload.updatedAt)} · 完成 ${humanValue(payload.completedAt)}`,
    `完成轮次：${rounds.count === undefined ? "读取失败" : `${humanValue(rounds.count)} 轮${rounds.latest ? ` · 最新第 ${humanValue(latest.ordinal)} 轮 ${humanValue(latest.completedAt)} · 结论 ${humanValue(latest.verdictState)}` : ""}`}`,
  ];
  return `${lines.join("\n")}\n`;
}

export function humanTaskIntelligence(payload: Record<string, unknown>): string {
  const overview = record(payload.overview);
  const participation = record(overview.participation);
  const statistics = payload.statistics === null || payload.statistics === undefined ? null : record(payload.statistics);
  const lines = [
    `任务流程智能 ${humanValue(payload.objectId)} · workflowRevision=${humanValue(payload.workflowRevision)}`,
    `步骤 ${humanValue(overview.stepCount)}（叶子 ${humanValue(overview.leafCount)} · 工作包 ${humanValue(overview.workPackageCount)}）` +
      ` · capturedAt=${humanValue(overview.capturedAt)}`,
    `参与：people=${humanValue(participation.people)} agents=${humanValue(participation.agents)} interactions=${humanValue(participation.interactions)}`,
    `历史统计：${statistics ? "已返回（派生汇总，不是正式事实）" : "未返回"}；步骤明细用 --steps；这些数字均来自捕获时可读事实。`,
  ];
  const page = record(payload.stepPage);
  if (payload.stepPage !== undefined) {
    const items = Array.isArray(page.items) ? page.items as unknown[] : [];
    lines.push(`步骤明细 ${items.length} 条 · 总计 ${humanValue(page.total)}${page.nextCursor ? " · 还有 nextCursor" : ""}`);
    for (const item of items) {
      const row = record(item);
      lines.push(`- ${humanValue(row.statusLabel ?? row.statusCode)} ${humanValue(row.name)} (${humanValue(row.objectId)})`);
    }
  }
  return `${lines.join("\n")}\n`;
}

export function humanReportCreate(payload: Record<string, unknown>): string {
  const report = record(payload.report);
  const query = record(report.query);
  return `reportId=${humanValue(payload.reportId ?? report.id)} · operationId=${humanValue(payload.operationId)} · outcome=${humanValue(payload.outcome)}\n` +
    `范围：from=${humanValue(query.from)} to=${humanValue(query.to)} timezone=${humanValue(query.timezone)} granularity=${humanValue(query.granularity)}\n`;
}

export function humanReportShow(payload: Record<string, unknown>): string {
  const query = record(payload.query);
  const capture = record(payload.capture);
  const coverage = record(payload.coverage);
  return `reportId=${humanValue(payload.id)} · capturedAt=${humanValue(capture.capturedAt)}\n` +
    `from=${humanValue(query.from)} to=${humanValue(query.to)} timezone=${humanValue(query.timezone)} granularity=${humanValue(query.granularity)}\n` +
    `样本任务 ${humanValue(payload.sampleTaskCount)} · 完成任务 ${humanValue(payload.completedTasks)} · coverage=${humanValue(coverage.state)}\n` +
    `下钻：xinzhi-cli xiezuo reports details ${humanValue(payload.id)} --section INSTANCES\n`;
}

export function humanReportOperation(payload: Record<string, unknown>): string {
  const report = record(payload.report);
  return `operationId=${humanValue(payload.operationId)} · outcome=${humanValue(payload.outcome)}${payload.reportId || report.id ? ` · reportId=${humanValue(payload.reportId ?? report.id)}` : ""}\n`;
}

export function humanReportDetails(payload: Record<string, unknown>): string {
  const items = Array.isArray(payload.items) ? payload.items as unknown[] : [];
  const lines = [`reportId=${humanValue(payload.reportId)} · section=${humanValue(payload.section)} · 本页 ${items.length} 条 · 总计 ${humanValue(payload.total)}`];
  for (const item of items) {
    const row = record(item);
    const instance = record(row.instance);
    const root = record(instance.root);
    const step = record(row.step);
    const rec = record(row.record);
    lines.push(`- ${humanValue(row.section)} · ${humanValue(root.name ?? step.name ?? rec.recordId ?? row.roundId ?? row.id ?? "")}`);
  }
  if (payload.nextCursor) lines.push(`nextCursor: ${humanValue(payload.nextCursor)}`);
  return `${lines.join("\n")}\n`;
}

export function humanReportExport(payload: Record<string, unknown>): string {
  return `已写入 ${humanValue(payload.output)}（${humanValue(payload.format)}${payload.section ? ` ${humanValue(payload.section)}` : ""}，${humanValue(payload.bytes)} 字节）\n`;
}

export function humanRounds(payload: Record<string, unknown>): string {
  const rounds = Array.isArray(payload.rounds) ? payload.rounds as unknown[] : [];
  const lines = [`rootObjectId=${humanValue(payload.rootObjectId)} · capturedAt=${humanValue(payload.capturedAt)} · ${rounds.length} 轮`];
  for (const round of rounds) {
    const row = record(round);
    const verdict = record(row.verdict);
    lines.push(`- 第 ${humanValue(row.ordinal)} 轮 ${humanValue(row.roundId)} · completedAt=${humanValue(row.completedAt)} · 结论 ${humanValue(verdict.state)}${verdict.decision ? ` / ${humanValue(verdict.decision)}` : ""}`);
  }
  return `${lines.join("\n")}\n`;
}

export function humanRecords(payload: Record<string, unknown>): string {
  const items = Array.isArray(payload.items) ? payload.items as unknown[] : [];
  const lines = [`记录 ${items.length} 条${payload.total !== undefined ? ` · 总计 ${humanValue(payload.total)}` : ""}`];
  for (const item of items) {
    const row = record(item);
    lines.push(`- ${humanValue(row.type)} ${humanValue(row.recordId)} · objectId=${humanValue(row.objectId)} · occurredAt=${humanValue(row.occurredAt)}`);
  }
  if (payload.nextCursor) lines.push(`nextCursor: ${humanValue(payload.nextCursor)}`);
  if (payload.warnings) for (const warning of payload.warnings as unknown[]) lines.push(`提示：${humanValue(warning)}`);
  return `${lines.join("\n")}\n`;
}

export function humanHistory(payload: Record<string, unknown>): string {
  const items = Array.isArray(payload.items) ? payload.items as unknown[] : [];
  const coverage = record(payload.coverage);
  const lines = [`历史修订 ${items.length} 条 · scope=${humanValue(coverage.scope)} · complete=${humanValue(coverage.complete)}`];
  for (const item of items) {
    const row = record(item);
    lines.push(`- ${humanValue(row.kind)} ${humanValue(row.id)} · objectId=${humanValue(row.objectId)} · createdAt=${humanValue(row.createdAt)}`);
  }
  if (payload.nextCursor) lines.push(`nextCursor: ${humanValue(payload.nextCursor)}`);
  if (payload.warnings) for (const warning of payload.warnings as unknown[]) lines.push(`提示：${humanValue(warning)}`);
  return `${lines.join("\n")}\n`;
}

export function humanTemplateVersions(payload: Record<string, unknown>): string {
  const versions = Array.isArray(payload.versions) ? payload.versions as unknown[] : [];
  const coverage = record(payload.coverage);
  const lines = [`模板版本 ${versions.length} 条 · template=${humanValue(payload.templateObjectId)} · 扫描历史 ${humanValue(payload.scannedHistoryItems)} 条`];
  for (const version of versions) {
    const row = record(version);
    const note = typeof row.note === "string" && row.note.trim() ? row.note : "未填写";
    const displayNote = note.length > 500 ? `${note.slice(0, 500)}…（${note.length} 字，--json 看全文）` : note;
    lines.push(`- 结构 v${humanValue(row.workflowVersion)} · 发布号 ${humanValue(row.number ?? "未编号")} · ${humanValue(row.workflowRevision)}` +
      ` · ${humanValue(row.createdAt)} · ${humanValue(row.createdByDisplayName ?? row.createdBy)} · ${displayNote}`);
  }
  if (coverage.complete === false) lines.push("版本列表仅限当前可读历史（coverage.complete=false）；不代表全部历史版本。");
  if (payload.nextCursor) lines.push(`nextCursor: ${humanValue(payload.nextCursor)}`);
  return `${lines.join("\n")}\n`;
}

export function humanTimeline(payload: Record<string, unknown>): string {
  const items = Array.isArray(payload.items) ? payload.items as unknown[] : [];
  const capture = record(payload.capture);
  const coverage = record(payload.coverage);
  const lines = [
    `时间线 ${items.length} 条 · root=${humanValue(payload.rootObjectId)} · workflowRevision=${humanValue(payload.workflowRevision)}`,
    `capture=${humanValue(capture.id)} · capturedAt=${humanValue(capture.capturedAt)} · coverage=${humanValue(coverage.state)}（${humanValue(coverage.provided)}/${humanValue(coverage.expected)}）`,
  ];
  for (const item of items) {
    const row = record(item);
    const actor = record(row.actor);
    const summary = row.summary ?? row.reason;
    const reason = row.reason && row.reason !== summary ? ` · 原因：${humanValue(row.reason)}` : "";
    const who = typeof actor.userId === "string" ? humanValue(actor.displayName ?? actor.userId) : "系统";
    lines.push(`- ${humanValue(row.occurredAt)} · ${humanValue(row.eventType)} · ${humanValue(row.objectName ?? row.objectId)} · ${who}${row.systemGenerated === true ? " [系统]" : ""}${summary ? ` · ${humanValue(summary)}` : ""}${reason}`);
  }
  if (Array.isArray(coverage.notes)) for (const note of coverage.notes as unknown[]) lines.push(`覆盖说明：${humanValue(note)}`);
  if (payload.nextCursor) lines.push(`nextCursor: ${humanValue(payload.nextCursor)}`);
  if (payload.warnings) for (const warning of payload.warnings as unknown[]) lines.push(`提示：${humanValue(warning)}`);
  return `${lines.join("\n")}\n`;
}

export function humanTaskTimings(payload: Record<string, unknown>): string {
  const items = Array.isArray(payload.items) ? payload.items as unknown[] : [];
  const capture = record(payload.capture);
  const coverage = record(payload.coverage);
  const lines = [
    `步骤时间 ${items.length} 项 · root=${humanValue(payload.rootObjectId)} · workflowRevision=${humanValue(payload.workflowRevision)}`,
    `capture=${humanValue(capture.id)} · capturedAt=${humanValue(capture.capturedAt)} · coverage=${humanValue(coverage.state)}（${humanValue(coverage.provided)}/${humanValue(coverage.expected)}）`,
  ];
  for (const item of items) {
    const row = record(item);
    const path = Array.isArray(row.stepPath) && (row.stepPath as unknown[]).length
      ? ` · 路径=${(row.stepPath as unknown[]).map(value => humanValue(value)).join("/")}` : "";
    lines.push(`- ${humanValue(row.objectName ?? row.objectId)}${row.isRoot === true ? " [根]" : ""} · ${humanValue(row.currentStatus)}（${humanValue(row.statusSemantic)}）${path}`);
    lines.push(`  开始=${humanValue(row.firstStartedAt)}${row.firstStartedAtSource ? ` [${humanValue(row.firstStartedAtSource)}]` : ""} · 完成=${humanValue(row.completedAt)} · blockedSince=${humanValue(row.blockedSince)} · lastBlockedAt=${humanValue(row.lastBlockedAt)}`);
    const intervals = Array.isArray(row.blockedIntervals) ? row.blockedIntervals as unknown[] : null;
    if (intervals === null) lines.push("  阻塞区间：无状态审计（null）");
    else if (intervals.length === 0) lines.push("  阻塞区间：无记录");
    else for (const interval of intervals) {
      const value = record(interval);
      lines.push(`  阻塞 ${humanValue(value.startedAt)} → ${humanValue(value.endedAt ?? "持续中")} · ${humanValue(value.durationMs ?? value.elapsedMsAtCapture)}ms · 原因：${humanValue(value.reason)}`);
    }
    if (row.totalBlockedMs !== null || row.blockedRecoveries !== null) {
      lines.push(`  已解除阻塞合计=${humanValue(row.totalBlockedMs)}ms · 恢复次数=${humanValue(row.blockedRecoveries)} · 等待外部合计=${humanValue(row.totalWaitingExternalMs)}ms`);
    }
    if (Array.isArray(row.reasons)) for (const reason of row.reasons as unknown[]) lines.push(`  说明：${humanValue(reason)}`);
  }
  if (Array.isArray(coverage.notes)) for (const note of coverage.notes as unknown[]) lines.push(`覆盖说明：${humanValue(note)}`);
  if (payload.nextCursor) lines.push(`nextCursor: ${humanValue(payload.nextCursor)}`);
  return `${lines.join("\n")}\n`;
}

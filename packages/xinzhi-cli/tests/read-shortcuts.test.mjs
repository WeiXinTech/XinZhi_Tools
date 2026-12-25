import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { XiezuoClient } from "../src/client.ts";
import {
  historyCommand, listDirectoryCommand, recordsCommand, reportsCreateCommand, reportsDetailsCommand,
  reportsExportCommand, reportsShowCommand, roundsCommand, taskIntelligenceCommand, taskShowCommand, taskTimingsCommand,
  templateVersionsCommand, timelineCommand,
} from "../src/read-cli.ts";

const json = (value, status = 200) => new Response(JSON.stringify(value), { status, headers: { "content-type": "application/json" } });
const base = "http://collab.test/api/collaboration/v1";

function clientWith(handler) {
  const calls = [];
  const fetchImpl = async (input, init = {}) => {
    const url = new URL(input);
    const headers = new Headers(init.headers);
    const body = typeof init.body === "string" ? JSON.parse(init.body) : undefined;
    const call = { method: init.method ?? "GET", path: url.pathname, query: Object.fromEntries(url.searchParams), headers, body };
    calls.push(call);
    return handler(call, calls);
  };
  const client = new XiezuoClient({ apiBase: base, organizationId: "org-1", accessToken: "token", fetch: fetchImpl, checkSchemaOnWrite: false });
  return { client, calls };
}

const taskItem = (id, overrides = {}) => ({
  object: { objectId: id, name: `任务 ${id}`, contentRevision: `c-${id}`, categories: [] },
  role: "TASK", independentTask: true, workflowRevision: `wf-${id}`, workflowVersion: 3,
  adoption: null, ownerObjectId: null, category: null, status: "IN_PROGRESS", archived: false, actions: ["READ"],
  ...overrides,
});

const templateItem = (id, overrides = {}) => ({
  object: { objectId: id, name: `模板 ${id}`, contentRevision: `c-${id}`, categories: [] },
  role: "TEMPLATE", independentTask: false, workflowRevision: `wf-${id}`, workflowVersion: 2,
  adoption: null, ownerObjectId: "template-owner", category: null, status: null, archived: false, actions: ["READ"],
  ...overrides,
});

function directoryResponse(items, overrides = {}) {
  return {
    schemaVersion: "collaboration-workflow-read-v1", rootScopeToken: "scope-token", items,
    total: items.length, nextCursor: "next-1", hasMoreVisible: true,
    capture: { id: "cap-1", capturedAt: "2026-12-21T00:00:00.000Z", cutoff: "10", usageCutoff: null },
    coverage: { state: "COMPLETE", provided: items.length, expected: items.length, missing: null, conflicts: 0, invalid: 0, reasons: [] },
    totals: { tasks: items.length, templates: 0, active: items.length, archived: 0, statuses: [] },
    ...overrides,
  };
}

test("tasks list defaults to active independent root tasks and skips archived/nested rows", async () => {
  const items = [
    taskItem("root-active"),
    taskItem("root-archived", { archived: true }),
    taskItem("nested-task", { ownerObjectId: "root-active", independentTask: true }),
    taskItem("non-independent-root", { independentTask: false }),
  ];
  const { client, calls } = clientWith(() => json(directoryResponse(items)));
  const value = await listDirectoryCommand(client, {}, "TASK");
  assert.equal(calls.length, 1);
  assert.equal(calls[0].method, "GET");
  assert.equal(calls[0].path, "/api/collaboration/v1/workflow-directory");
  assert.deepEqual(calls[0].query, { role: "TASK", management: "active" });
  assert.equal(calls[0].headers.get("x-wxt-organization-id"), "org-1");
  assert.deepEqual(value.items.map(item => item.object.objectId), ["root-active"]);
  assert.equal(value.nextCursor, "next-1");
  assert.equal(value.rootScopeToken, "scope-token");
  assert.deepEqual(value.coverage, directoryResponse(items).coverage);
  assert.deepEqual(value.scopeEcho, {
    role: "TASK", management: "active", query: "", templateId: null,
    includeArchived: false, archivedOnly: false, rootOnly: true,
  });

  const archived = await listDirectoryCommand(client, { archived: true }, "TASK");
  assert.equal(calls.at(-1).query.management, "archived");
  assert.deepEqual(archived.items.map(item => item.object.objectId), ["root-archived"]);
  assert.equal(archived.scopeEcho.management, "archived");
  assert.equal(archived.scopeEcho.archivedOnly, true);
  assert.equal(archived.scopeEcho.includeArchived, false);

  const withArchived = await listDirectoryCommand(client, { "include-archived": true }, "TASK");
  assert.equal(calls.at(-1).query.management, "all");
  assert.deepEqual(withArchived.items.map(item => item.object.objectId), ["root-active", "root-archived"]);
  assert.equal(withArchived.scopeEcho.management, "all");
  assert.equal(withArchived.scopeEcho.includeArchived, true);
  assert.equal(withArchived.scopeEcho.archivedOnly, false);

  const filtered = await listDirectoryCommand(client, { query: "计划", template: "tpl-9", limit: "20", cursor: "cur-a" }, "TASK");
  assert.deepEqual(calls.at(-1).query, { role: "TASK", management: "active", query: "计划", templateId: "tpl-9", limit: "20", cursor: "cur-a" });
  assert.equal(filtered.scopeEcho.query, "计划");
  assert.equal(filtered.scopeEcho.templateId, "tpl-9");

  const before = calls.length;
  await assert.rejects(() => listDirectoryCommand(client, { archived: true, "include-archived": true }, "TASK"),
    error => error.code === "ARGUMENT_ERROR" && /只能选一个/.test(error.message));
  assert.equal(calls.length, before, "conflicting flags fail before any request");
});

test("templates list keeps non-root templates and skips archived ones", async () => {
  const items = [
    templateItem("tpl-active", { independentTask: false, ownerObjectId: "org-owner" }),
    templateItem("tpl-archived", { archived: true }),
  ];
  const { client, calls } = clientWith(() => json(directoryResponse(items)));
  const value = await listDirectoryCommand(client, {}, "TEMPLATE");
  assert.deepEqual(calls.at(-1).query, { role: "TEMPLATE", management: "active" });
  assert.equal(calls.at(-1).headers.get("x-wxt-organization-id"), "org-1");
  assert.deepEqual(value.items.map(item => item.object.objectId), ["tpl-active"]);
  assert.deepEqual(value.scopeEcho, {
    role: "TEMPLATE", management: "active", query: "", templateId: null,
    includeArchived: false, archivedOnly: false, rootOnly: false,
  });

  const withArchived = await listDirectoryCommand(client, { "include-archived": true }, "TEMPLATE");
  assert.equal(calls.at(-1).query.management, "all");
  assert.deepEqual(withArchived.items.map(item => item.object.objectId), ["tpl-active", "tpl-archived"]);
  assert.equal(withArchived.scopeEcho.rootOnly, false);

  const before = calls.length;
  await assert.rejects(() => listDirectoryCommand(client, { template: "tpl-1" }, "TEMPLATE"),
    error => error.code === "ARGUMENT_ERROR" && /--template 只用于 tasks list/.test(error.message));
  assert.equal(calls.length, before);
});

test("templates versions filters workflow-definition revisions and exposes the exact note", async () => {
  const historyItem = (id, version, number, note) => ({
    id, objectId: "tpl-1", objectName: "模板", kind: "CONTROL", createdAt: `2026-12-20T00:0${version}:00.000Z`,
    createdBy: "u-1", createdByDisplayName: "马功磊",
    document: { type: "workflow-definition", workflowVersion: version, workflowRevision: id,
      templatePublication: { number }, ...(note === undefined ? {} : { templatePublicationNote: note }) },
  });
  const page = (items, extra = {}) => ({
    items, nextCursor: null, coverage: { complete: true, scope: "tpl-1:object" }, ...extra,
  });
  const { client, calls } = clientWith(() => json(page([
    { id: "content-1", kind: "CONTENT", document: { type: "task" } },
    historyItem("wf-rev-2", 2, "1.1.6", "补 10 步交付物提示"),
    historyItem("wf-rev-1", 1, "1.1.5"),
    { id: "control-1", kind: "CONTROL", document: { type: "other" } },
  ])));
  const value = await templateVersionsCommand(client, {}, "tpl-1");
  assert.equal(calls.at(-1).path, "/api/collaboration/v1/objects/tpl-1/history");
  assert.deepEqual(calls.at(-1).query, { scope: "object", order: "newest" });
  assert.equal(value.scannedHistoryItems, 4);
  assert.deepEqual(value.versions.map(row => [row.workflowVersion, row.workflowRevision, row.number]), [
    [2, "wf-rev-2", "1.1.6"], [1, "wf-rev-1", "1.1.5"],
  ]);
  assert.equal(value.versions[0].note, "补 10 步交付物提示");
  assert.equal(value.versions[0].hasNote, true);
  assert.equal(value.versions[0].createdByDisplayName, "马功磊");
  assert.equal(value.versions[1].note, null);
  assert.equal(value.versions[1].hasNote, false);

  const paged = {
    "": page([historyItem("wf-rev-3", 3, "1.1.7", "第三版")], { nextCursor: "h-next", coverage: { complete: false, scope: "tpl-1:object" } }),
    "h-next": page([historyItem("wf-rev-2", 2, "1.1.6", "第二版")], { coverage: { complete: true, scope: "tpl-1:object" } }),
  };
  const { client: pagedClient } = clientWith(call => json(paged[call.query.cursor ?? ""]));
  const all = await templateVersionsCommand(pagedClient, { all: true }, "tpl-1");
  assert.deepEqual(all.versions.map(row => row.workflowVersion), [3, 2]);
  assert.equal(all.scannedHistoryItems, 2);
  assert.deepEqual(all.coverage, { complete: true, scope: "tpl-1:object" });
});

test("tasks list --all follows nextCursor and merges filtered items across pages", async () => {
  const pages = {
    "": directoryResponse([taskItem("root-a"), taskItem("root-archived-a", { archived: true })], { nextCursor: "cursor-1" }),
    "cursor-1": directoryResponse([taskItem("root-b"), taskItem("nested-b", { ownerObjectId: "root-b" })], {
      nextCursor: null, hasMoreVisible: false, rootScopeToken: "scope-token",
    }),
  };
  const { client, calls } = clientWith(({ query }) => json(pages[query.cursor ?? ""]));
  const value = await listDirectoryCommand(client, { all: true, query: "x" }, "TASK");
  assert.equal(calls.length, 2);
  assert.deepEqual(calls[0].query, { role: "TASK", management: "active", query: "x" });
  assert.deepEqual(calls[1].query, { role: "TASK", management: "active", query: "x", cursor: "cursor-1" });
  assert.deepEqual(value.items.map(item => item.object.objectId), ["root-a", "root-b"]);
  assert.equal(value.nextCursor, null);
  assert.equal(value.pages, 2);
  assert.deepEqual(value.pagination, { pages: 2, complete: true, nextCursor: null, maxPages: 500 });
  assert.deepEqual(value.coverage, pages[""].coverage);
  assert.deepEqual(value.scopeEcho, {
    role: "TASK", management: "active", query: "x", templateId: null,
    includeArchived: false, archivedOnly: false, rootOnly: true, all: true,
  });
});

test("tasks show returns adoption, workflow version, timestamps and rounds summary without body text", async () => {
  const object = {
    id: "task-1", organizationId: "org-1", ownerUserId: "u-1", ownerObjectId: null, format: "task", name: "发布准备",
    contentRevision: "content-1", controlRevision: "control-1", baseline: "b", frozen: false, archived: false, deleted: false,
    status: "IN_PROGRESS", progress: "进行中", body: "SECRET BODY TEXT", bodyUpdatedAt: "2026-12-20T00:00:00.000Z",
    progressUpdatedAt: "2026-12-20T01:00:00.000Z", createdAt: "2026-12-18T00:00:00.000Z", updatedAt: "2026-12-20T02:00:00.000Z", actions: ["READ"],
  };
  const workflow = {
    schemaVersion: "collaboration-workflow-read-v2", objectId: "task-1", revision: "wf-9", guideVersion: "2026-12-17.1",
    fieldHints: { task: {}, step: {}, stepOverrides: {} }, version: 9, role: "TASK", independentTask: true,
    root: { objectId: "task-1", contentRevision: "content-1", name: "发布准备", categories: [] }, rules: {},
    adoption: { revision: "adoption-1", taskObjectId: "task-1", template: { objectId: "tpl-1", contentRevision: "tc-1", workflowRevision: "tw-1" },
      templateVersionLabel: "v2.3", effectiveFrom: "2026-12-19T00:00:00.000Z", scopeObjectIds: ["task-1"], mappings: [] },
    steps: [], links: [], nextCursor: null, hasMoreVisible: false,
    capture: { id: "cap-1", capturedAt: "2026-12-21T00:00:00.000Z", cutoff: "10", usageCutoff: null }, coverage: {},
  };
  const rounds = {
    schemaVersion: "collaboration-workflow-rounds-v1", rootObjectId: "task-1", capturedAt: "2026-12-21T03:00:00.000Z",
    rounds: [
      { roundId: "round-1", rootObjectId: "task-1", ordinal: 1, completedAt: "2026-12-19T08:00:00.000Z",
        verdict: { state: "NONE", decision: null, decidedAt: null } },
      { roundId: "round-2", rootObjectId: "task-1", ordinal: 2, completedAt: "2026-12-20T08:00:00.000Z",
        verdict: { state: "NOT_PASSED", decision: "NOT_PASSED", decidedAt: "2026-12-20T09:00:00.000Z" } },
    ],
  };
  const { client, calls } = clientWith(({ path }) => {
    if (path.endsWith("/objects/task-1/workflow-rounds")) return json(rounds);
    if (path.endsWith("/objects/task-1/workflow")) return json(workflow);
    if (path.endsWith("/objects/task-1")) return json(object);
    throw new Error(`unexpected path ${path}`);
  });
  const value = await taskShowCommand(client, "task-1");
  assert.equal(calls.length, 3);
  assert.ok(calls.every(call => call.headers.get("x-wxt-organization-id") === "org-1"));
  assert.equal(value.taskId, "task-1");
  assert.equal(value.adoption.revision, "adoption-1");
  assert.equal(value.templateVersionLabel, "v2.3");
  assert.equal(value.workflowVersion, 9);
  assert.equal(value.workflowRevision, "wf-9");
  assert.equal(value.createdAt, "2026-12-18T00:00:00.000Z");
  assert.equal(value.updatedAt, "2026-12-20T02:00:00.000Z");
  assert.equal(value.completedAt, "2026-12-20T08:00:00.000Z");
  assert.equal(value.rounds.count, 2);
  assert.equal(value.rounds.latest.roundId, "round-2");
  assert.equal(value.rounds.latest.verdictState, "NOT_PASSED");
  assert.deepEqual(value.warnings, []);
  assert(!JSON.stringify(value).includes("SECRET BODY TEXT"), "task show never emits object body");

  const failing = clientWith(({ path }) => {
    if (path.endsWith("/objects/task-1/workflow-rounds")) return json({ error: { code: "NOT_FOUND" } }, 404);
    if (path.endsWith("/objects/task-1/workflow")) return json(workflow);
    return json(object);
  });
  const partial = await taskShowCommand(failing.client, "task-1");
  assert.equal(partial.adoption.revision, "adoption-1");
  assert.equal(partial.completedAt, null);
  assert.equal(partial.rounds, null);
  assert.equal(partial.warnings.length, 1);
  assert.match(partial.warnings[0], /workflow-rounds 读取失败（NOT_FOUND）/);
});

test("reports create builds the exact public request envelope with quick flags and idempotent retry key", async () => {
  const applied = { schemaVersion: "collaboration-workflow-report-result-v1", operationId: "op-fixed-1", outcome: "APPLIED", reportId: "wfr-1",
    report: { id: "wfr-1", query: { from: "2026-01-01T00:00:00+08:00", to: "2026-02-01T00:00:00+08:00" } } };
  const { client, calls } = clientWith(() => json(applied));
  const from = "2026-01-01T00:00:00+08:00";
  const to = "2026-02-01T00:00:00+08:00";
  const value = await reportsCreateCommand(client, {
    task: "task-1", template: "tpl-1", from, to, timezone: "Asia/Shanghai", granularity: "week", "operation-id": "op-fixed-1",
  });
  assert.equal(value.reportId, "wfr-1");
  assert.equal(calls.length, 1);
  assert.equal(calls[0].method, "POST");
  assert.equal(calls[0].path, "/api/collaboration/v1/workflow-reports");
  assert.equal(calls[0].headers.get("x-wxt-organization-id"), "org-1");
  assert.equal(calls[0].headers.get("content-type"), "application/json");
  assert.deepEqual(calls[0].body, {
    schemaVersion: "collaboration-workflow-report-request-v1", operationId: "op-fixed-1", idempotencyKey: "op-fixed-1",
    query: { rootObjectIds: ["task-1"], templateId: "tpl-1", from, to, timezone: "Asia/Shanghai", granularity: "WEEK" },
  });

  const generated = await reportsCreateCommand(client, { task: "task-1", from, to });
  const generatedBody = calls.at(-1).body;
  assert.equal(generatedBody.schemaVersion, "collaboration-workflow-report-request-v1");
  assert.match(generatedBody.operationId, /^xinzhi-[0-9a-f-]{36}$/u);
  assert.equal(generatedBody.idempotencyKey, generatedBody.operationId);
  assert.deepEqual(generatedBody.query, {
    rootObjectIds: ["task-1"], from, to, timezone: "Asia/Singapore", granularity: "MONTH",
  });

  const dir = mkdtempSync(join(tmpdir(), "xinzhi-report-create-"));
  const file = join(dir, "request.json");
  writeFileSync(file, JSON.stringify({
    schemaVersion: "collaboration-workflow-report-request-v1", operationId: "op-file", idempotencyKey: "idem-file",
    query: { rootObjectIds: ["task-9"], from: "2026-01-01T00:00:00Z", to: "2026-01-31T00:00:00Z", timezone: "UTC", granularity: "DAY" },
  }));
  await reportsCreateCommand(client, { file });
  assert.deepEqual(calls.at(-1).body, {
    schemaVersion: "collaboration-workflow-report-request-v1", operationId: "op-file", idempotencyKey: "idem-file",
    query: { rootObjectIds: ["task-9"], from: "2026-01-01T00:00:00Z", to: "2026-01-31T00:00:00Z", timezone: "UTC", granularity: "DAY" },
  });

  const minimalFile = join(dir, "minimal.json");
  writeFileSync(minimalFile, JSON.stringify({
    query: { templateId: "tpl-7", from, to },
  }));
  await reportsCreateCommand(client, { file: minimalFile, "operation-id": "op-override" });
  assert.deepEqual(calls.at(-1).body, {
    schemaVersion: "collaboration-workflow-report-request-v1", operationId: "op-override", idempotencyKey: "op-override",
    query: { templateId: "tpl-7", from, to, timezone: "Asia/Singapore", granularity: "MONTH" },
  });

  const allAnalysisFile = join(dir, "all-analysis.json");
  writeFileSync(allAnalysisFile, JSON.stringify({ query: { rootScopeToken: "scope-1", analysisPeriod: "all", templateId: "tpl-1" } }));
  await reportsCreateCommand(client, { file: allAnalysisFile, "operation-id": "op-all" });
  assert.deepEqual(calls.at(-1).body, {
    schemaVersion: "collaboration-workflow-report-request-v1", operationId: "op-all", idempotencyKey: "op-all",
    query: { rootScopeToken: "scope-1", analysisPeriod: "all", templateId: "tpl-1", timezone: "Asia/Singapore", granularity: "MONTH" },
  });

  const before = calls.length;
  await assert.rejects(() => reportsCreateCommand(client, { task: "task-1", to }),
    error => error.code === "ARGUMENT_ERROR" && /--from/.test(error.message) && /3660/.test(error.message));
  await assert.rejects(() => reportsCreateCommand(client, { task: "task-1", from: "2015-01-01T00:00:00Z", to: "2026-01-01T00:00:00Z" }),
    error => error.code === "ARGUMENT_ERROR" && /不能超过 3660 天/.test(error.message));
  await assert.rejects(() => reportsCreateCommand(client, { task: "task-1", from, to, granularity: "HOUR" }),
    error => error.code === "ARGUMENT_ERROR" && /--granularity/.test(error.message));
  assert.equal(calls.length, before, "invalid requests fail before any network call");
});

test("reports export writes raw response text once and refuses to overwrite existing files", async () => {
  const csv = "\uFEFFreportId,capturedAt\r\nwfr-1,2026-12-21T00:00:00.000Z\r\n";
  const { client, calls } = clientWith(() => new Response(csv, {
    status: 200, headers: { "content-type": "text/csv; charset=utf-8", "x-wxt-capture-id": "cap-1", "content-disposition": "attachment; filename=\"report.csv\"" },
  }));
  const dir = mkdtempSync(join(tmpdir(), "xinzhi-report-export-"));
  const output = join(dir, "report.csv");
  const value = await reportsExportCommand(client, { format: "csv", section: "instances", output }, "wfr-1");
  assert.equal(calls.length, 1);
  assert.equal(calls[0].path, "/api/collaboration/v1/workflow-reports/wfr-1/export");
  assert.deepEqual(calls[0].query, { format: "CSV", section: "INSTANCES" });
  assert.equal(calls[0].headers.get("x-wxt-organization-id"), "org-1");
  assert.equal(readFileSync(output, "utf8"), csv);
  assert.equal(value.reportId, "wfr-1");
  assert.equal(value.format, "CSV");
  assert.equal(value.section, "INSTANCES");
  assert.equal(value.output, resolve(output));
  assert.equal(value.captureId, "cap-1");
  assert.equal(value.bytes, Buffer.byteLength(csv, "utf8"));
  assert(!("text" in value) && !JSON.stringify(value).includes("capturedAt"), "export body is not echoed in the result");

  await assert.rejects(() => reportsExportCommand(client, { format: "csv", section: "INSTANCES", output }, "wfr-1"),
    error => error.code === "FILE_EXISTS" && /不会覆盖已有文件/.test(error.message));
  assert.equal(calls.length, 1, "existing target fails before requesting export");

  await assert.rejects(() => reportsExportCommand(client, { format: "csv", output: join(dir, "other.csv") }, "wfr-1"),
    error => error.code === "ARGUMENT_ERROR" && /--section/.test(error.message));
  assert.equal(calls.length, 1);
});

test("reports show, details and operation call the documented report endpoints", async () => {
  const { client, calls } = clientWith(({ path }) => {
    if (path.endsWith("/details")) return json({ schemaVersion: "collaboration-workflow-report-v1", reportId: "wfr-1", section: "INSTANCES", items: [], nextCursor: null, total: 0 });
    if (path.includes("/workflow-report-operations/")) return json({ operationId: "op-1", outcome: "APPLIED", reportId: "wfr-1" });
    return json({ id: "wfr-1", schemaVersion: "collaboration-workflow-report-v1" });
  });
  const show = await reportsShowCommand(client, "wfr-1");
  assert.equal(show.id, "wfr-1");
  assert.equal(calls.at(-1).path, "/api/collaboration/v1/workflow-reports/wfr-1");

  const details = await reportsDetailsCommand(client, { section: "instances", limit: "20", cursor: "d-1", template: "tpl-1", root: "task-1", currency: "cny", sort: "recent" }, "wfr-1");
  assert.equal(details.section, "INSTANCES");
  assert.deepEqual(calls.at(-1).query, { section: "INSTANCES", limit: "20", cursor: "d-1", templateId: "tpl-1", rootObjectId: "task-1", currency: "CNY", sort: "RECENT" });

  await assert.rejects(() => reportsDetailsCommand(client, {}, "wfr-1"),
    error => error.code === "ARGUMENT_ERROR" && /--section/.test(error.message));
});

test("rounds, records and history keep the server response and add scopeEcho; records --all merges pages", async () => {
  const roundsPage = { schemaVersion: "collaboration-workflow-rounds-v1", rootObjectId: "root-1", capturedAt: "2026-12-21T00:00:00.000Z", rounds: [{ roundId: "r1", ordinal: 1 }] };
  const recordPages = {
    "": { items: [{ type: "deliverable", recordId: "d1" }], nextCursor: "r-cursor", total: 2, coverage: { complete: false, scope: "root-1" } },
    "r-cursor": { items: [{ type: "deliverable", recordId: "d2" }], nextCursor: null, total: 2 },
  };
  const historyPage = { items: [{ id: "rev-1", objectId: "root-1", kind: "CONTENT" }], nextCursor: "h-next", coverage: { complete: false, scope: "root-1:descendants" } };
  const { client, calls } = clientWith(({ path, query }) => {
    if (path.endsWith("/workflow-rounds")) return json(roundsPage);
    if (path.endsWith("/workflow-records")) return json(recordPages[query.cursor ?? ""]);
    if (path.endsWith("/history")) return json(historyPage);
    throw new Error(`unexpected path ${path}`);
  });

  const rounds = await roundsCommand(client, "root-1");
  assert.deepEqual(rounds.rounds, roundsPage.rounds);
  assert.deepEqual(rounds.scopeEcho, { rootObjectId: "root-1" });

  const records = await recordsCommand(client, { types: "deliverable, objection, deliverable", history: true, all: true }, "root-1");
  assert.equal(calls.filter(call => call.path.endsWith("/workflow-records")).length, 2);
  assert.deepEqual(calls.at(-2).query, { types: "deliverable,objection", history: "true" });
  assert.deepEqual(calls.at(-1).query, { types: "deliverable,objection", history: "true", cursor: "r-cursor" });
  assert.deepEqual(records.items.map(item => item.recordId), ["d1", "d2"]);
  assert.equal(records.nextCursor, null);
  assert.equal(records.pages, 2);
  assert.equal(records.pagination.complete, true);
  assert.deepEqual(records.coverage, recordPages[""].coverage);
  assert.deepEqual(records.scopeEcho, { rootObjectId: "root-1", types: ["deliverable", "objection"], history: true, limit: null, cursor: null, all: true });

  const history = await historyCommand(client, { scope: "descendants", limit: "10", cursor: "h-start" }, "root-1");
  assert.deepEqual(calls.at(-1).query, { scope: "descendants", limit: "10", cursor: "h-start" });
  assert.deepEqual(history.items, historyPage.items);
  assert.equal(history.nextCursor, "h-next");
  assert.deepEqual(history.scopeEcho, { rootObjectId: "root-1", scope: "descendants", limit: 10, cursor: "h-start", all: false });

  await assert.rejects(() => historyCommand(client, { scope: "everything" }, "root-1"),
    error => error.code === "ARGUMENT_ERROR" && /--scope/.test(error.message));
});

test("timeline forwards exact filters, keeps the fixed snapshot and merges --all pages", async () => {
  const pages = {
    "": { schemaVersion: "collaboration-workflow-timeline-v1", rootObjectId: "root-1", workflowRevision: "wf-1",
      capture: { id: "cqs-1", capturedAt: "2026-12-22T00:00:00.000000Z", cutoff: "cutoff-1", usageCutoff: null },
      items: [{ id: "chg:1", eventType: "CREATE", occurredAt: "2026-12-22T00:00:00.000001Z" }],
      nextCursor: "tl-cursor", coverage: { state: "COMPLETE", expected: 2, provided: 2, missing: 0, conflicts: 0, invalid: 0, reasons: [] } },
    "tl-cursor": { schemaVersion: "collaboration-workflow-timeline-v1", rootObjectId: "root-1", workflowRevision: "wf-1",
      capture: { id: "cqs-1", capturedAt: "2026-12-22T00:00:00.000000Z", cutoff: "cutoff-1", usageCutoff: null },
      items: [{ id: "rec:2", eventType: "DRIVER", occurredAt: "2026-12-22T00:00:00.000002Z" }],
      nextCursor: null, coverage: { state: "COMPLETE", expected: 2, provided: 2, missing: 0, conflicts: 0, invalid: 0, reasons: [] } },
  };
  const { client, calls } = clientWith(({ path, query }) => {
    if (path.endsWith("/objects/root-1/workflow-timeline")) return json(pages[query.cursor ?? ""] ?? pages[""]);
    throw new Error(`unexpected path ${path}`);
  });
  const single = await timelineCommand(client, { from: "2026-12-21T00:00:00Z", to: "2026-12-22T00:00:00Z",
    types: "PROGRESS, LIFECYCLE ,PROGRESS", "workflow-revision": "wf-1", limit: "100", cursor: "start" }, "root-1");
  assert.deepEqual(calls.at(-1).query, { workflowRevision: "wf-1", from: "2026-12-21T00:00:00Z", to: "2026-12-22T00:00:00Z",
    types: "PROGRESS,LIFECYCLE", limit: "100", cursor: "start" });
  assert.deepEqual(single.items, pages[""].items);
  assert.equal(single.nextCursor, "tl-cursor");
  assert.deepEqual(single.scopeEcho, { rootObjectId: "root-1", workflowRevision: "wf-1",
    from: "2026-12-21T00:00:00Z", to: "2026-12-22T00:00:00Z", types: ["PROGRESS", "LIFECYCLE"],
    limit: 100, cursor: "start", all: false });
  const merged = await timelineCommand(client, { all: true }, "root-1");
  assert.equal(calls.filter(call => call.path.endsWith("/workflow-timeline")).length, 3);
  assert.deepEqual(calls.at(-2).query, {});
  assert.deepEqual(calls.at(-1).query, { cursor: "tl-cursor" });
  assert.deepEqual(merged.items.map(item => item.id), ["chg:1", "rec:2"]);
  assert.equal(merged.nextCursor, null);
  assert.equal(merged.pages, 2);
  assert.equal(merged.pagination.complete, true);
  assert.deepEqual(merged.coverage, pages[""].coverage);
  assert.deepEqual(merged.scopeEcho, { rootObjectId: "root-1", workflowRevision: null, from: null, to: null,
    types: null, limit: null, cursor: null, all: true });
  await assert.rejects(() => timelineCommand(client, { limit: "101" }, "root-1"),
    error => error.code === "ARGUMENT_ERROR" && /1–100/.test(error.message));
  await assert.rejects(() => timelineCommand(client, { types: " , " }, "root-1"),
    error => error.code === "ARGUMENT_ERROR" && /--types/.test(error.message));
  await assert.rejects(() => timelineCommand(client, { from: "2026-12-22T00:00:00Z", to: "2026-12-21T00:00:00Z" }, "root-1"),
    error => error.code === "ARGUMENT_ERROR" && /--from/.test(error.message));
});

test("tasks timings forwards the exact revision and merges --all pages on the same fixed snapshot", async () => {
  const coverage = { state: "COMPLETE", expected: 2, provided: 2, missing: 0, conflicts: 0, invalid: 0, reasons: [] };
  const pages = {
    "": { schemaVersion: "collaboration-workflow-step-timings-v1", rootObjectId: "root-1", workflowRevision: "wf-1",
      capture: { id: "cqs-1", capturedAt: "2026-12-22T00:00:00.000000Z", cutoff: "cutoff-1", usageCutoff: null },
      items: [{ objectId: "root-1", objectName: "根任务", isRoot: true, currentStatus: "IN_PROGRESS" }],
      nextCursor: "st-cursor", coverage },
    "st-cursor": { schemaVersion: "collaboration-workflow-step-timings-v1", rootObjectId: "root-1", workflowRevision: "wf-1",
      capture: { id: "cqs-1", capturedAt: "2026-12-22T00:00:00.000000Z", cutoff: "cutoff-1", usageCutoff: null },
      items: [{ objectId: "step-1", objectName: "步骤", isRoot: false, currentStatus: "BLOCKED" }],
      nextCursor: null, coverage },
  };
  const { client, calls } = clientWith(({ path, query }) => {
    if (path.endsWith("/objects/root-1/workflow-step-timings")) return json(pages[query.cursor ?? ""] ?? pages[""]);
    throw new Error(`unexpected path ${path}`);
  });
  const single = await taskTimingsCommand(client, { "workflow-revision": "wf-1", limit: "100", cursor: "start" }, "root-1");
  assert.deepEqual(calls.at(-1).query, { workflowRevision: "wf-1", limit: "100", cursor: "start" });
  assert.deepEqual(single.scopeEcho, { rootObjectId: "root-1", workflowRevision: "wf-1",
    limit: 100, cursor: "start", all: false });
  assert.equal(single.nextCursor, "st-cursor");
  assert.equal(single.items[0].objectId, "root-1");

  const merged = await taskTimingsCommand(client, { all: true }, "root-1");
  assert.equal(calls.filter(call => call.path.endsWith("/workflow-step-timings")).length, 3);
  assert.deepEqual(calls.at(-2).query, {});
  assert.deepEqual(calls.at(-1).query, { cursor: "st-cursor" });
  assert.deepEqual(merged.items.map(item => item.objectId), ["root-1", "step-1"]);
  assert.equal(merged.pages, 2);
  assert.equal(merged.nextCursor, null);
  assert.equal(merged.pagination.complete, true);
  assert.deepEqual(merged.coverage, coverage);
  assert.deepEqual(merged.scopeEcho, { rootObjectId: "root-1", workflowRevision: null, limit: null, cursor: null, all: true });

  await assert.rejects(() => taskTimingsCommand(client, { limit: "201" }, "root-1"),
    error => error.code === "ARGUMENT_ERROR" && /1–200/.test(error.message));
  await assert.rejects(() => taskTimingsCommand(client, { cursor: "  " }, "root-1"),
    error => error.code === "ARGUMENT_ERROR" && /--cursor/.test(error.message));
});

test("tasks intelligence resolves the current revision and pages steps on the same snapshot", async () => {
  const view = {
    objectId: "task-1", workflowRevision: "wf-1", statistics: null,
    overview: { stepCount: 2, leafCount: 2, snapshotToken: "snap-1", capturedAt: "2026-12-22T00:00:00.000000Z",
      participation: { people: 1, agents: 0, interactions: 3 } },
  };
  const step = (objectId, statusCode, statusLabel) => ({ objectId, name: `步骤 ${objectId}`, statusCode, statusLabel,
    path: ["wp-1", objectId], pathNames: ["工作包", `步骤 ${objectId}`], isLeaf: true, workPackageId: "wp-1" });
  const pages = {
    "": { objectId: "task-1", workflowRevision: "wf-1", capturedAt: "2026-12-22T00:00:00.000000Z", total: 2,
      items: [step("s1", "BLOCKED", "阻塞")], nextCursor: "step-cursor" },
    "step-cursor": { objectId: "task-1", workflowRevision: "wf-1", capturedAt: "2026-12-22T00:00:00.000000Z", total: 2,
      items: [step("s2", "COMPLETED", "已完成")], nextCursor: null },
  };
  const { client, calls } = clientWith(({ path, query }) => {
    if (path.endsWith("/objects/task-1/workflow")) return json({ revision: "wf-1", version: 2, role: "TASK", independentTask: true, steps: [] });
    if (path.endsWith("/task-workflow-intelligence")) return json(view);
    if (path.endsWith("/task-workflow-intelligence/steps")) return json(pages[query.cursor ?? ""] ?? pages[""]);
    throw new Error(`unexpected path ${path}`);
  });

  const summary = await taskIntelligenceCommand(client, {}, "task-1");
  assert.equal(calls.length, 2);
  assert.equal(calls[0].path, "/api/collaboration/v1/objects/task-1/workflow");
  assert.deepEqual(calls[1].query, { objectId: "task-1", workflowRevision: "wf-1" });
  assert.equal(summary.overview.stepCount, 2);
  assert.deepEqual(summary.scopeEcho, { objectId: "task-1", workflowRevision: "wf-1",
    requestedWorkflowRevision: null, steps: false });
  assert.doesNotThrow(() => JSON.parse(JSON.stringify(summary)));

  const detailed = await taskIntelligenceCommand(client, { steps: true, query: "验收", "status-code": "BLOCKED",
    "work-package": "wp-1", "leaf-only": true, limit: "100", cursor: "start" }, "task-1");
  assert.deepEqual(calls.at(-1).query, { objectId: "task-1", workflowRevision: "wf-1", snapshotToken: "snap-1",
    query: "验收", statusCode: "BLOCKED", workPackageId: "wp-1", leafOnly: "true", limit: "100", cursor: "start" });
  assert.deepEqual(detailed.stepPage.items.map(item => item.objectId), ["s1"]);
  assert.equal(detailed.stepPage.nextCursor, "step-cursor");
  assert.equal(detailed.scopeEcho.steps, true);
  assert.equal(detailed.scopeEcho.statusCode, "BLOCKED");
  assert.equal(detailed.scopeEcho.leafOnly, true);

  const beforeAll = calls.length;
  const all = await taskIntelligenceCommand(client, { steps: true, all: true }, "task-1");
  assert.equal(calls.length - beforeAll, 4, "workflow + summary + two step pages");
  assert.deepEqual(calls.at(-2).query, { objectId: "task-1", workflowRevision: "wf-1", snapshotToken: "snap-1" });
  assert.deepEqual(calls.at(-1).query, { objectId: "task-1", workflowRevision: "wf-1", snapshotToken: "snap-1",
    cursor: "step-cursor" });
  assert.deepEqual(all.stepPage.items.map(item => item.objectId), ["s1", "s2"]);
  assert.equal(all.stepPage.pages, 2);
  assert.equal(all.stepPage.nextCursor, null);
  assert.equal(all.stepPage.pagination.complete, true);
  assert.equal(all.scopeEcho.all, true);

  const beforePinned = calls.length;
  const pinned = await taskIntelligenceCommand(client, { "workflow-revision": "wf-old" }, "task-1");
  assert.equal(calls.length - beforePinned, 1, "an exact revision skips workflow resolution");
  assert.equal(calls.at(-1).query.workflowRevision, "wf-old");
  assert.equal(pinned.scopeEcho.requestedWorkflowRevision, "wf-old");

  const beforeInvalid = calls.length;
  await assert.rejects(() => taskIntelligenceCommand(client, { query: "x" }, "task-1"),
    error => error.code === "ARGUMENT_ERROR" && /--steps/.test(error.message));
  await assert.rejects(() => taskIntelligenceCommand(client, { limit: "101" }, "task-1"),
    error => error.code === "ARGUMENT_ERROR" && /--steps/.test(error.message));
  await assert.rejects(() => taskIntelligenceCommand(client, { steps: true, limit: "101" }, "task-1"),
    error => error.code === "ARGUMENT_ERROR" && /1–100/.test(error.message));
  await assert.rejects(() => taskIntelligenceCommand(client, { steps: true, "status-code": "BLOCKED", unregistered: true }, "task-1"),
    error => error.code === "ARGUMENT_ERROR" && /只能选一个/.test(error.message));
  assert.equal(calls.length, beforeInvalid, "invalid options fail before any request");

  const noWorkflow = clientWith(({ path, query }) => {
    if (path.endsWith("/objects/task-2/workflow")) return json({ error: { code: "WORKFLOW_NOT_DEFINED" } }, 422);
    if (path.endsWith("/task-workflow-intelligence")) return json({ objectId: "task-2", workflowRevision: null,
      overview: { stepCount: 0, leafCount: 0, snapshotToken: "snap-root", capturedAt: "2026-12-22T00:00:00.000000Z" },
      statistics: null });
    throw new Error(`unexpected path ${path}`);
  });
  const rootOnly = await taskIntelligenceCommand(noWorkflow.client, {}, "task-2");
  assert.deepEqual(noWorkflow.calls.at(-1).query, { objectId: "task-2" });
  assert.equal(rootOnly.workflowRevision, null);
});

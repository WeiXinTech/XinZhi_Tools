import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { spawn, spawnSync } from "node:child_process";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { XiezuoClient, presentStatus, resolveAvailableStatus } from "../src/index.ts";

const json = (value, status = 200) => new Response(JSON.stringify(value), { status, headers: { "content-type": "application/json" } });
const apiError = (code, status) => json({ error: { code } }, status);
const base = "http://collab.test/api/collaboration/v1";
const defaults = { statuses: ["WAITING", "IN_PROGRESS", "BLOCKED", "COMPLETED", "CANCELLED"], timezone: "Asia/Singapore", multiParent: false };
const hints = { input: "输入提示", process: "过程提示", output: "交付提示" };

function stepState(id, name, status = "WAITING") {
  const meta = { input: { hint: "输入提示" } };
  return { objectId: id, name, status, statusRaw: status, statusCode: status,
    semantic: status === "COMPLETED" ? "done" : status === "IN_PROGRESS" ? "running" : "queued",
    statusLabel: status === "COMPLETED" ? "执行完成" : status === "IN_PROGRESS" ? "进行中" : "待开始",
    availableStatuses: presentStatus(status, defaults).availableStatuses, controlRevision: `ctl-${id}`,
    contentRevision: `cur-${id}`, categories: [
      { id: "input", label: "任务详情", provided: true, bodyBytes: 3 },
      { id: "process", label: "执行方案", provided: false, bodyBytes: 0 },
      { id: "output", label: "交付物", provided: false, bodyBytes: 0 }],
    legacyBodyBytes: 0, progressUpdatedAt: "2026-12-17T00:01:02.000Z", progress: `${name}的最新进展`,
    archived: false, deleted: false };
}

test("show is exactly 3 batched reads and exposes index-level facts without body text", async () => {
  const workflow = {
    schemaVersion: "collaboration-workflow-read-v2", objectId: "task-1", revision: "wf-7", guideVersion: "2026-12-17.1",
    fieldHints: { task: hints, step: hints, stepOverrides: { a: { input: "只有步骤 a 覆盖" } } }, version: 7, role: "TASK", independentTask: true,
    root: { objectId: "task-1", contentRevision: "root-c", name: "任务", categories: [] }, rules: {}, adoption: null, rootPlan: {},
    steps: [
      { placementId: "a", parentPlacementId: null, pin: { objectId: "obj-a", contentRevision: "old-a", workflowRevision: "wf-7" },
        content: { objectId: "obj-a", contentRevision: "old-a", name: "准备", categories: [] }, actions: [], fieldHints: hints },
      { placementId: "b", parentPlacementId: null, pin: { objectId: "obj-b", contentRevision: "cur-b", workflowRevision: "wf-7" },
        content: { objectId: "obj-b", contentRevision: "cur-b", name: "核验", categories: [] }, actions: [] }],
    links: [{ id: "d1", fromPlacementId: "a", toPlacementId: "b", kind: "DEPENDENCY", label: "先于" }],
    nextCursor: null, hasMoreVisible: false,
    capture: { id: "capture", capturedAt: "2026-12-17T00:00:00.000Z", cutoff: "cut", usageCutoff: null }, coverage: { state: "COMPLETE" },
  };
  const states = { schemaVersion: "collaboration-workflow-progress-v2", objectId: "task-1", revision: "wf-7",
    capturedAt: "2026-12-17T00:00:01.000Z", steps: [stepState("obj-a", "准备", "IN_PROGRESS"),
      { ...stepState("obj-b", "核验", "WAITING"), contentRevision: "cur-b" }],
    contentAdoptions: [
      { workflowObjectId: "task-1", workflowRevision: "wf-7", placementId: "a", objectId: "obj-a",
        adoptedContentRevision: "old-a", currentContentRevision: "cur-obj-a",
        state: "source-newer", changedFields: ["input", "output"] },
      { workflowObjectId: "task-1", workflowRevision: "wf-7", placementId: "b", objectId: "obj-b",
        adoptedContentRevision: "cur-b", currentContentRevision: "cur-b",
        state: "adopted", changedFields: [] },
      { workflowObjectId: "nested-workflow", workflowRevision: "nested-rev", placementId: "a", objectId: "obj-a",
        adoptedContentRevision: "nested-old", currentContentRevision: "nested-new",
        state: "source-newer", changedFields: ["input"] }] };
  const root = { id: "task-1", organizationId: "org", ownerUserId: "u", ownerObjectId: null, format: "task", name: "任务", contentRevision: "root-c",
    controlRevision: "root-ctl", baseline: "b", frozen: false, archived: false, deleted: false, status: "IN_PROGRESS", defaults,
    progress: "根进展", bodyUpdatedAt: "2026-12-17T00:00:00.000Z", progressUpdatedAt: "2026-12-17T00:00:02.000Z",
    actions: ["READ"], body: "SECRET ROOT BODY TEXT" };
  const calls = [];
  const fetchImpl = async (input, init) => {
    const url = new URL(input); calls.push(`${init.method} ${url.pathname}${url.search}`);
    if (url.pathname.endsWith("/objects/task-1/workflow")) return json(workflow);
    if (url.pathname.endsWith("/objects/task-1/workflow-progress")) return json(states);
    if (url.pathname.endsWith("/objects/task-1")) return json(root);
    throw new Error(`unexpected ${url}`);
  };
  const client = new XiezuoClient({ apiBase: base, organizationId: "org", accessToken: "token", fetch: fetchImpl, checkSchemaOnWrite: false });
  const value = await client.show("task-1");
  assert.equal(calls.length, 3);
  assert.match(calls[0], /\/workflow\?limit=200$/);
  assert.match(calls[1], /\/workflow-progress\?revision=wf-7$/);
  assert.equal(value.guideVersion, "2026-12-17.1");
  assert.equal(value.capturedAt, "2026-12-17T00:00:00.000Z");
  assert.equal(value.stateCapturedAt, "2026-12-17T00:00:01.000Z");
  assert.equal(value.workflow.revision, "wf-7");
  assert.equal(value.workflow.rootContentRevision, "root-c");
  assert.equal(value.steps[0].fieldHintsOverride?.input, "只有步骤 a 覆盖");
  assert.equal(value.steps[1].fieldHintsOverride, undefined);
  assert(value.steps.every(step => !("fieldHints" in step)), "full default step hints are not repeated per step");
  assert.deepEqual(value.steps[1].dependsOn, ["a"]);
  assert.equal(value.steps[0].pinBehind, true);
  assert.equal(value.steps[1].pinBehind, false);
  assert.equal(value.steps[0].contentAdoption.state, "source-newer");
  assert.deepEqual(value.steps[0].contentAdoption.changedFields, ["input", "output"]);
  assert.equal(value.steps[0].contentAdoption.adoptedContentRevision, "old-a");
  assert.equal(value.steps[0].contentAdoption.currentContentRevision, "cur-obj-a");
  assert.equal(value.steps[0].contentAdoption.workflowRevision, "wf-7",
    "a nested workflow reusing the same placement id does not replace the root adoption");
  assert.equal(value.steps[1].contentAdoption.state, "adopted");
  assert(!value.warnings.some(warning => warning.includes("pin 落后")), "show reports source updates without a failure-style pin warning");
  assert.equal(value.steps[0].status, "IN_PROGRESS");
  assert.equal(value.steps[0].categories.find(category => category.id === "input").bodyBytes, 3);
  assert.equal(value.steps[0].progress, "准备的最新进展");
  assert.equal(value.root.status, "IN_PROGRESS");
  assert(!JSON.stringify(value).includes("SECRET ROOT BODY TEXT"), "show never emits body text");
});

test("step show reads only the selected category, paginates its bytes, and reports status/progress", async () => {
  const object = { id: "step-1", name: "准备材料", contentRevision: "content-1", controlRevision: "control-1", status: "IN_PROGRESS",
    defaults, progress: "准备中", progressUpdatedAt: "2026-12-17T00:01:02.000Z", archived: false, deleted: false, actions: ["READ", "PROGRESS"] };
  const pages = [{ body: "ab", range: { start: 0, end: 2, totalBytes: 4, nextStart: 2, complete: false } },
    { body: "cd", range: { start: 2, end: 4, totalBytes: 4, nextStart: null, complete: true } }];
  const calls = [];
  const fetchImpl = async (input, init) => {
    const url = new URL(input); calls.push(`${init.method} ${url.pathname}${url.search}`);
    if (url.pathname.endsWith("/objects/step-1/source")) {
      if (url.searchParams.get("category") === "output" && url.searchParams.get("start") === "99") return apiError("SOURCE_CATEGORY_NOT_PROVIDED", 422);
      if (url.searchParams.get("category") === "output") return apiError("SOURCE_CATEGORY_NOT_PROVIDED", 422);
      return json({ schemaVersion: "collaboration-source-range-v1", objectId: "step-1", revision: "content-1",
        category: "input", label: "任务详情", ...pages[Number(url.searchParams.get("start")) === 0 ? 0 : 1] });
    }
    if (url.pathname.endsWith("/objects/step-1")) return json(object);
    throw new Error(`unexpected ${url}`);
  };
  const client = new XiezuoClient({ apiBase: base, organizationId: "org", accessToken: "token", fetch: fetchImpl });
  const value = await client.stepShow("step-1", { category: "input" });
  assert.equal(calls.length, 3);
  assert.equal(value.body, "abcd");
  assert.equal(value.range.totalBytes, 4);
  assert.equal(value.range.complete, true);
  assert.equal(value.category, "input");
  assert.equal(value.label, "任务详情");
  assert.equal(value.statusLabel, "进行中");
  assert.equal(value.progress, "准备中");
  assert.match(calls[1], /category=input/);
  assert.match(calls[1], /length=262144/);

  const one = await client.stepShow("step-1", { category: "input", length: 2 });
  assert.equal(one.body, "ab");
  assert.equal(one.range.nextStart, 2);
  assert.equal(one.range.complete, false);
  assert.match(calls.at(-1), /length=2/);

  const missing = await client.stepShow("step-1", { category: "output" });
  assert.equal(missing.provided, false);
  assert.equal(missing.body, "");
  assert.equal(missing.range.totalBytes, 0);
  const withoutCategory = await client.stepShow("step-1");
  assert.equal(withoutCategory.category, undefined);
  assert.equal(withoutCategory.body, undefined);
  assert.equal(withoutCategory.contentRevision, "content-1");
});

test("semantic writes resolve custom available statuses and read back; missing text never calls the server", async () => {
  const customDefaults = { statuses: ["BACKLOG", "DOING", "REVIEW", "DONE", "CANCELED"], timezone: "Asia/Singapore", multiParent: false,
    statusSemantics: { BACKLOG: "waiting", DOING: "running", REVIEW: "blocked", DONE: "completed", CANCELED: "cancelled" },
    statusNames: { DOING: "执行中", DONE: "已完成", CANCELED: "已取消" } };
  assert.equal(resolveAvailableStatus(customDefaults, "running").code, "DOING");
  assert.equal(resolveAvailableStatus(customDefaults, "completed").code, "DONE");
  assert.equal(resolveAvailableStatus(customDefaults, "cancelled").code, "CANCELED");
  assert.equal(resolveAvailableStatus(customDefaults, "blocked").code, "REVIEW");
  assert.throws(() => resolveAvailableStatus(customDefaults, "awaiting_confirmation"), error => error.code === "STATUS_SEMANTIC_UNAVAILABLE" && error.message.includes("REVIEW"));
  assert.equal(presentStatus("DONE", customDefaults).semantic, "done");
  assert.equal(presentStatus("DONE", customDefaults).statusLabel, "已完成");

  let object = { id: "step-2", name: "核验", contentRevision: "content-1", controlRevision: "control-1", status: "BACKLOG",
    defaults: customDefaults, progress: "", progressUpdatedAt: null, archived: false, deleted: false, actions: ["READ", "PROGRESS"],
    ownerObjectId: null };
  const calls = [];
  const fetchImpl = async (input, init) => {
    const url = new URL(input); calls.push(`${init.method} ${url.pathname}${url.search}`);
    if (url.pathname.endsWith("/objects/step-2") && init.method === "GET") return json({ ...object });
    if (url.pathname.endsWith("/commands") && init.method === "POST") {
      const body = JSON.parse(init.body);
      object = { ...object, controlRevision: "control-2", status: body.input.status ?? object.status, progress: body.input.text };
      return json({ schemaVersion: "collaboration-result-v1", operationId: body.operationId, outcome: "APPLIED", code: "APPLIED",
        objectId: "step-2", controlRevision: "control-2", contentRevision: "content-1" });
    }
    if (url.pathname.endsWith("/source")) {
      if (url.searchParams.get("category") !== "input") return apiError("SOURCE_CATEGORY_NOT_PROVIDED", 422);
      return json({ schemaVersion: "collaboration-source-range-v1", objectId: "step-2", revision: "content-1", category: "input",
        label: "任务详情", body: "x", range: { start: 0, end: 1, totalBytes: 1, nextStart: null, complete: true } });
    }
    throw new Error(`unexpected ${url}`);
  };
  const client = new XiezuoClient({ apiBase: base, organizationId: "org", accessToken: "token", fetch: fetchImpl, checkSchemaOnWrite: false });
  const started = await client.stepStart("step-2", { text: "开始核验" });
  const startCommand = calls.find(call => call.startsWith("POST /api/collaboration/v1/commands"));
  assert(startCommand);
  assert.equal(started.selectedStatus.code, "DOING");
  assert.equal(started.operationId, started.result.operationId);
  assert.equal(started.readback.status, "DOING");
  assert.equal(started.readback.progress, "开始核验");

  const progressed = await client.stepProgress("step-2", "有新进展");
  assert.equal(progressed.result.outcome, "APPLIED");
  assert.equal(progressed.selectedStatus, undefined);
  assert.equal(progressed.readback.status, "DOING");
  const skipped = await client.stepSkip("step-2", "不再需要");
  assert.equal(skipped.selectedStatus.code, "CANCELED");
  const completed = await client.stepComplete("step-2", "已经完成");
  assert.equal(completed.selectedStatus.code, "DONE");
  assert(completed.warnings.some(warning => warning.includes("process") && warning.includes("output")), "missing body categories are reported, not blocked");
  assert.equal(completed.result.outcome, "APPLIED");

  const before = calls.length;
  await assert.rejects(client.stepStart("step-2", ""), error => error.code === "PROGRESS_TEXT_REQUIRED");
  await assert.rejects(client.stepComplete("step-2", { text: "" }), error => error.code === "PROGRESS_TEXT_REQUIRED");
  assert.equal(calls.length, before, "missing text is an argument error before any network read/write");
});

test("schemaDigest must match the fetched /schema and drift stops old-structure high-level writes", async () => {
  const schemaText = JSON.stringify({ schemaVersion: "test", definitions: {} });
  const digest = createHash("sha256").update(schemaText, "utf8").digest("hex");
  const capabilities = { schemaVersion: "v1", commandSchemaVersion: "v1", schemaUrl: "/schema", schemaDigest: digest,
    writebackGuide: { version: "2026-12-17.1", summary: "s", content: "必须从平台读取的规范", fieldHints: { task: hints, step: hints },
      lifecycleHints: { start: "一", update: "二", complete: "三" } }, actions: [], limits: {} };
  const fetchFor = (digestValue) => async (input) => {
    const url = new URL(input);
    if (url.pathname.endsWith("/capabilities")) return json({ ...capabilities, schemaDigest: digestValue });
    if (url.pathname.endsWith("/schema")) return new Response(schemaText, { status: 200, headers: { "content-type": "application/json" } });
    throw new Error(`unexpected ${url}`);
  };
  const good = new XiezuoClient({ apiBase: base, organizationId: "org", accessToken: "token", fetch: fetchFor(digest),
    lastSeenSchemaDigest: digest });
  const guide = await good.guide();
  assert.equal(guide.version, "2026-12-17.1");
  assert.equal(guide.content, "必须从平台读取的规范");
  assert.equal(good.verifiedSchemaDigest, digest);

  const mismatch = new XiezuoClient({ apiBase: base, organizationId: "org", accessToken: "token", fetch: fetchFor("0".repeat(64)) });
  await assert.rejects(mismatch.verifySchema(), error => error.code === "SCHEMA_DIGEST_MISMATCH");

  const drifted = new XiezuoClient({ apiBase: base, organizationId: "org", accessToken: "token", fetch: fetchFor(digest),
    lastSeenSchemaDigest: "old-digest" });
  await drifted.verifySchema();
  assert.equal(drifted.schemaDrift.previous, "old-digest");
  assert.equal(drifted.schemaDrift.current, digest);
  await assert.rejects(drifted.stepStart("step-3", "需要写"), error => error.code === "SCHEMA_DRIFT_UPGRADE_REQUIRED");
});

test("CLI reports missing progress text as a parameter error without touching network", () => {
  const cli = fileURLToPath(new URL("../src/cli.ts", import.meta.url));
  const env = { ...process.env, XINZHI_CLI_HOME: mkdtempSync(join(tmpdir(), "xinzhi-cli-test-")), XINZHI_API_BASE: "", XINZHI_ORG_ID: "",
    TSX_TSCONFIG_PATH: fileURLToPath(new URL("../tsconfig.json", import.meta.url)) };
  const result = spawnSync(process.execPath, ["--import", "tsx", cli, "xiezuo", "step", "start", "cob_step", "--json"],
    { cwd: fileURLToPath(new URL("../../..", import.meta.url)), env, encoding: "utf8" });
  assert.equal(result.status, 1, result.stderr);
  const payload = JSON.parse(result.stderr.trim());
  assert.equal(payload.error.code, "PROGRESS_TEXT_REQUIRED");
  const version = spawnSync(process.execPath, ["--import", "tsx", cli, "--version"], { cwd: fileURLToPath(new URL("../../..", import.meta.url)), env, encoding: "utf8" });
  assert.equal(version.status, 0);
  assert.match(version.stdout, /^xinzhi-cli 0\.1\.6/u);
});

test("step content sends one workflow/content command with fetched labels and reports pin lag without updating the workflow", async () => {
  const initial = { id: "step-4", name: "产出交付物", contentRevision: "content-1", controlRevision: "control-1", status: "IN_PROGRESS",
    defaults, progress: "正在写", progressUpdatedAt: null, archived: false, deleted: false, actions: ["READ", "EDIT", "PROGRESS"],
    ownerObjectId: "task-4" };
  let contentRevision = "content-1";
  const calls = [];
  const fetchImpl = async (input, init) => {
    const url = new URL(input); calls.push(`${init.method} ${url.pathname}${url.search}`);
    if (url.pathname.endsWith("/objects/step-4") && init.method === "GET") return json({ ...initial, contentRevision });
    if (url.pathname.endsWith("/objects/task-4") && init.method === "GET") return json({ id: "task-4", ownerObjectId: null });
    if (url.pathname.endsWith("/source")) {
      const category = url.searchParams.get("category");
      return json({ schemaVersion: "collaboration-source-range-v1", objectId: "step-4", revision: "content-1", category,
        label: category === "input" ? "自定义任务详情" : category === "process" ? "自定义执行方案" : "自定义交付物",
        body: "x", range: { start: 0, end: 1, totalBytes: 1, nextStart: null, complete: true } });
    }
    if (url.pathname.endsWith("/commands") && init.method === "POST") {
      const body = JSON.parse(init.body);
      assert.equal(body.kind, "workflow");
      assert.equal(body.input.action, "content");
      assert.equal(body.organizationId, undefined, "HTTP commands bind organization by header, not an MCP-style envelope field");
      assert.equal(body.expected.content, "content-1");
      assert.equal(body.input.categories.input.label, "自定义任务详情");
      assert.equal(body.input.categories.process.source, "过程正文");
      assert.equal(body.input.categories.output, undefined);
      contentRevision = "content-2";
      return json({ schemaVersion: "collaboration-result-v1", operationId: body.operationId, outcome: "APPLIED", code: "APPLIED",
        objectId: "step-4", contentRevision: "content-2", controlRevision: "control-1" });
    }
    if (url.pathname.endsWith("/objects/task-4/workflow")) {
      return json({ revision: "wf-4", steps: [{ placementId: "deliver", pin: { objectId: "step-4", contentRevision: "content-1", workflowRevision: "wf-4" } }] });
    }
    throw new Error(`unexpected ${url}`);
  };
  const client = new XiezuoClient({ apiBase: base, organizationId: "org", accessToken: "token", fetch: fetchImpl, checkSchemaOnWrite: false });
  const value = await client.stepContent("step-4", { input: "输入正文", process: "过程正文" });
  assert.equal(value.contentRevision, "content-2");
  assert.equal(value.pinBehind, true);
  assert.equal(value.pin.contentRevision, "content-1");
  assert(value.warnings.some(warning => warning.includes("来源有新修订，当前流程未采用")));
  assert(!value.warnings.some(warning => warning.includes("pin 仍指向旧正文版本")));
  assert(!calls.some(call => call.includes("workflow/define")), "content never changes the workflow structure");
  assert.equal(calls.filter(call => call.startsWith("POST ")).length, 1);

  const before = calls.length;
  await assert.rejects(client.stepContent("step-4", {}), error => error.code === "CONTENT_REQUIRED");
  assert.equal(calls.length, before);
});

test("CLI guide loads credentials from its private config home, verifies schema digest, and prints JSON", async () => {
  const { createServer } = await import("node:http");
  const { writeFileSync, readFileSync } = await import("node:fs");
  const schemaText = JSON.stringify({ schemaVersion: "cli-guide-test", definitions: {} });
  const digest = createHash("sha256").update(schemaText, "utf8").digest("hex");
  const apiBase = "http://127.0.0.1:39877/api/collaboration/v1";
  const requests = [];
  const guide = { version: "2026-12-17.1", summary: "摘要", content: "平台唯一的 writebackGuide 全文",
    fieldHints: { task: hints, step: hints }, lifecycleHints: { start: "开始", update: "进展", complete: "完成" } };
  const capabilities = { schemaVersion: "cli-guide-test", commandSchemaVersion: "v1", schemaUrl: "/schema", schemaDigest: digest,
    writebackGuide: guide, actions: [], limits: {} };
  const server = createServer((request, response) => {
    requests.push(`${request.method} ${request.url} ${request.headers.authorization ?? ""}`);
    response.setHeader("content-type", "application/json");
    if (request.url === "/api/collaboration/v1/capabilities") response.end(JSON.stringify(capabilities));
    else if (request.url === "/api/collaboration/v1/schema") response.end(schemaText);
    else { response.statusCode = 404; response.end(JSON.stringify({ error: { code: "NOT_FOUND" } })); }
  });
  await new Promise((resolve, reject) => { server.once("error", reject); server.listen(39877, "127.0.0.1", resolve); });
  try {
    const home = mkdtempSync(join(tmpdir(), "xinzhi-cli-guide-"));
    writeFileSync(join(home, "config.json"), JSON.stringify({ apiBase, organizationId: "org-guide", clientId: "xinzhi-cli",
      schemaDigests: { [apiBase]: digest } }));
    writeFileSync(join(home, "credentials.json"), JSON.stringify({ version: 1, credentials: { [apiBase]: {
      apiBase, accessToken: "cli-access-token", clientId: "xinzhi-cli", resource: "http://127.0.0.1:39877/api/collaboration",
      refreshToken: "unused", expiresAt: Date.now() + 3600_000, tokenEndpoint: "http://127.0.0.1:39877/token" } } }));
    const cli = fileURLToPath(new URL("../src/cli.ts", import.meta.url));
    const cwd = fileURLToPath(new URL("../../..", import.meta.url));
    const child = spawn(process.execPath, ["--import", "tsx", cli, "xiezuo", "guide", "--json"], { cwd,
      env: { ...process.env, XINZHI_CLI_HOME: home, TSX_TSCONFIG_PATH: fileURLToPath(new URL("../tsconfig.json", import.meta.url)),
        XINZHI_API_BASE: "", XINZHI_ORG_ID: "" }, stdio: ["ignore", "pipe", "pipe"] });
    let stdout = "", stderr = "";
    child.stdout.on("data", chunk => { stdout += chunk; });
    child.stderr.on("data", chunk => { stderr += chunk; });
    const code = await new Promise(resolve => child.on("close", resolve));
    assert.equal(code, 0, stderr);
    const payload = JSON.parse(stdout);
    assert.equal(payload.version, "2026-12-17.1");
    assert.equal(payload.content, "平台唯一的 writebackGuide 全文");
    assert(requests.some(line => line.startsWith("GET /api/collaboration/v1/capabilities Bearer cli-access-token")));
    assert(requests.some(line => line.includes("/api/collaboration/v1/schema")));
    const saved = JSON.parse(readFileSync(join(home, "config.json"), "utf8"));
    assert.equal(saved.schemaDigests[apiBase], digest);
  } finally { await new Promise(resolve => server.close(resolve)); }
});

test("OAuth discovery, PKCE and refresh use the standard endpoints and rotate the stored refresh token", async () => {
  const { discoverOAuth, createPkce, authorizationUrl, refreshCredential } = await import("../src/index.ts");
  const issuer = "http://collab.test/oauth";
  const resource = "http://collab.test/api/collaboration";
  const seen = [];
  const fetchImpl = async (input, init) => {
    const url = String(input); seen.push(url);
    if (url.endsWith("/.well-known/oauth-protected-resource/api/collaboration"))
      return json({ resource, authorization_servers: [issuer] });
    if (url.endsWith("/.well-known/oauth-authorization-server/oauth"))
      return json({ issuer, authorization_endpoint: `${issuer}/auth`, token_endpoint: `${issuer}/token`,
        revocation_endpoint: `${issuer}/token/revocation` });
    if (url === `${issuer}/token` && init?.method === "POST") {
      const form = new URLSearchParams(String(init.body));
      assert.equal(form.get("grant_type"), "refresh_token");
      assert.equal(form.get("refresh_token"), "refresh-1");
      assert.equal(form.get("client_id"), "xinzhi-cli");
      assert.equal(form.get("resource"), resource);
      return json({ access_token: "access-2", refresh_token: "refresh-2", token_type: "Bearer", expires_in: 1800, scope: "collaboration:read:v2" });
    }
    throw new Error(`unexpected ${url}`);
  };
  const discovery = await discoverOAuth("http://collab.test/api/collaboration/v1", { fetch: fetchImpl });
  assert.equal(discovery.resource, resource);
  assert.equal(discovery.issuer, issuer);
  assert.equal(discovery.metadata.authorization_endpoint, `${issuer}/auth`);
  assert.deepEqual(seen, [
    "http://collab.test/.well-known/oauth-protected-resource/api/collaboration",
    "http://collab.test/.well-known/oauth-authorization-server/oauth",
  ]);
  const pkce = createPkce();
  assert.equal(pkce.verifier.length, 86);
  assert.equal(createHash("sha256").update(pkce.verifier).digest("base64url"), pkce.challenge);
  const url = new URL(authorizationUrl(discovery, { clientId: "xinzhi-cli", redirectUri: "http://127.0.0.1:53682/callback",
    scope: "collaboration:read:v2 collaboration:write:v2 offline_access", state: "state-1", codeChallenge: pkce.challenge }));
  assert.equal(url.searchParams.get("code_challenge_method"), "S256");
  assert.equal(url.searchParams.get("resource"), resource);
  assert.equal(url.searchParams.get("prompt"), "consent");
  assert.equal(url.searchParams.get("redirect_uri"), "http://127.0.0.1:53682/callback");
  const refreshed = await refreshCredential({ apiBase: "http://collab.test/api/collaboration/v1", accessToken: "access-1",
    refreshToken: "refresh-1", clientId: "xinzhi-cli", resource, tokenEndpoint: `${issuer}/token` }, fetchImpl);
  assert.equal(refreshed.accessToken, "access-2");
  assert.equal(refreshed.refreshToken, "refresh-2");
  assert(refreshed.expiresAt > Date.now());
});

test("SDK workflow patch preparation auto-fills fresh workflow, root-control and per-step content revisions from reads", async () => {
  const calls = [];
  const workflow = { objectId: "task-5", revision: "wf-5", steps: [{ placementId: "core", parentPlacementId: null,
    pin: { objectId: "step-5", contentRevision: "pin-old", workflowRevision: null }, content: { name: "核验" } }] };
  const states = { schemaVersion: "collaboration-workflow-progress-v2", objectId: "task-5", revision: "wf-5",
    capturedAt: "2026-12-17T00:00:00.000Z", steps: [stepState("step-5", "核验", "IN_PROGRESS")].map(step => ({ ...step, contentRevision: "cur-5" })) };
  const fetchImpl = async (input, init) => {
    const url = new URL(input); calls.push(`${init.method} ${url.pathname}`);
    if (url.pathname.endsWith("/objects/task-5/workflow")) return json(workflow);
    if (url.pathname.endsWith("/objects/task-5/workflow-progress")) return json(states);
    if (url.pathname.endsWith("/objects/task-5")) return json({ id: "task-5", controlRevision: "root-ctl", contentRevision: "root-c" });
    throw new Error(`unexpected ${url}`);
  };
  const client = new XiezuoClient({ apiBase: base, organizationId: "org", accessToken: "token", fetch: fetchImpl, checkSchemaOnWrite: false });
  const prepared = await client.prepareWorkflowPatch("task-5", { updateSteps: [{ placementId: "core", name: "核验新版" }],
    addSteps: [{ placementId: "new", parentPlacementId: "core", name: "新步骤" }], fieldHints: { task: { input: "提示" } } });
  assert.equal(calls.some(call => call.startsWith("POST ")), false, "dry-run preparation sends no write");
  assert.equal(prepared.input.expectedWorkflowRevision, "wf-5");
  assert.equal(prepared.input.updateSteps[0].expectedContentRevision, "cur-5");
  assert.equal(prepared.expected.control, "root-ctl");
  assert.equal(prepared.input.updateSteps[0].name, "核验新版");
  assert.equal(prepared.input.addSteps[0].placementId, "new");
  const explicit = await client.prepareWorkflowPatch("task-5", { updateSteps: [{ placementId: "core", name: "核验新版",
    expectedContentRevision: "explicit-rev" }] });
  assert.equal(explicit.input.updateSteps[0].expectedContentRevision, "explicit-rev", "an explicitly supplied content CAS is preserved");
});

test("step content --sync-pin is one workflow patch command that updates content and pin together", async () => {
  const step = { id: "step-6", name: "核验", contentRevision: "old-rev", controlRevision: "step-ctl", status: "IN_PROGRESS",
    defaults, progress: "核验中", progressUpdatedAt: null, archived: false, deleted: false, actions: ["READ", "EDIT", "PROGRESS"], ownerObjectId: "task-6" };
  const initialWorkflow = { objectId: "task-6", revision: "wf-6", version: 6, role: "TASK", independentTask: true,
    guideVersion: "2026-12-17.1", steps: [{ placementId: "core", parentPlacementId: null,
      pin: { objectId: "step-6", contentRevision: "old-rev", workflowRevision: null }, content: { name: "核验" }, actions: [] }], links: [] };
  const nextWorkflow = { ...initialWorkflow, revision: "wf-7", version: 7, steps: [{ ...initialWorkflow.steps[0],
    pin: { objectId: "step-6", contentRevision: "new-rev", workflowRevision: "wf-7" } }] };
  let currentRevision = "old-rev";
  const posts = [];
  const calls = [];
  const fetchImpl = async (input, init) => {
    const url = new URL(input); calls.push(`${init.method} ${url.pathname}${url.search}`);
    if (url.pathname.endsWith("/objects/step-6") && init.method === "GET") return json({ ...step, contentRevision: currentRevision });
    if (url.pathname.endsWith("/objects/task-6") && init.method === "GET") return json({ id: "task-6", ownerObjectId: null,
      controlRevision: "root-ctl", contentRevision: "root-rev" });
    if (url.pathname.endsWith("/objects/task-6/workflow") && init.method === "GET") return json(url.searchParams.get("revision") === "wf-7" ? nextWorkflow : initialWorkflow);
    if (url.pathname.endsWith("/source")) return json({ schemaVersion: "collaboration-source-range-v1", objectId: "step-6", revision: currentRevision,
      category: "input", label: "任务详情", body: "x", range: { start: 0, end: 1, totalBytes: 1, nextStart: null, complete: true } });
    if (url.pathname.endsWith("/commands") && init.method === "POST") {
      const body = JSON.parse(init.body); posts.push(body);
      assert.equal(body.kind, "workflow"); assert.equal(body.input.action, "patch");
      assert.equal(body.expected.control, "root-ctl"); assert.equal(body.input.expectedWorkflowRevision, "wf-6");
      assert.deepEqual(body.input.updateSteps, [{ placementId: "core", categories: { input: { label: "任务详情", source: "新正文" } }, expectedContentRevision: "old-rev" }]);
      currentRevision = "new-rev";
      return json({ schemaVersion: "collaboration-result-v1", operationId: body.operationId, outcome: "APPLIED", code: "APPLIED",
        objectId: "task-6", workflow: { revision: "wf-7", version: 7, role: "TASK", templateAdoptionRevision: null } });
    }
    throw new Error(`unexpected ${init.method} ${url}`);
  };
  const client = new XiezuoClient({ apiBase: base, organizationId: "org", accessToken: "token", fetch: fetchImpl, checkSchemaOnWrite: false });
  const value = await client.stepContent("step-6", { input: "新正文" }, { syncPin: true });
  assert.equal(posts.length, 1, "sync-pin sends exactly one workflow/patch command");
  assert.equal(value.operationId, posts[0].operationId);
  assert.equal(value.contentRevision, "new-rev");
  assert.equal(value.pinBehind, false);
  assert.equal(value.pin.contentRevision, "new-rev");
  assert.equal(value.readback.contentRevision, "new-rev");
  assert(!calls.some(call => call.includes("/commands") && !call.includes("POST")), "no second write command was issued");
});

test("step content --sync-pin turns a NO_CHANGE patch into one explicit adopt-content command", async () => {
  const step = { id: "step-6b", name: "核验", contentRevision: "new-rev", controlRevision: "step-ctl", status: "IN_PROGRESS",
    defaults, progress: "核验中", progressUpdatedAt: null, archived: false, deleted: false, actions: ["READ", "EDIT", "PROGRESS"],
    ownerObjectId: "task-6b" };
  const initialWorkflow = { objectId: "task-6b", revision: "wf-6", version: 6, role: "TASK", independentTask: true,
    guideVersion: "2026-12-17.1", steps: [{ placementId: "core", parentPlacementId: null,
      pin: { objectId: "step-6b", contentRevision: "old-rev", workflowRevision: null }, content: { name: "核验" }, actions: [] }], links: [] };
  const nextWorkflow = { ...initialWorkflow, revision: "wf-7", version: 7, steps: [{ ...initialWorkflow.steps[0],
    pin: { objectId: "step-6b", contentRevision: "new-rev", workflowRevision: "wf-7" } }] };
  const posts = [];
  let adopted = false;
  const fetchImpl = async (input, init) => {
    const url = new URL(input);
    if (url.pathname.endsWith("/objects/step-6b") && init.method === "GET") return json(step);
    if (url.pathname.endsWith("/objects/task-6b") && init.method === "GET") return json({ id: "task-6b", ownerObjectId: null,
      controlRevision: "root-ctl", contentRevision: "root-rev" });
    if (url.pathname.endsWith("/objects/task-6b/workflow") && init.method === "GET") {
      return json(url.searchParams.get("revision") === "wf-7" || adopted ? nextWorkflow : initialWorkflow);
    }
    if (url.pathname.endsWith("/source")) return json({ schemaVersion: "collaboration-source-range-v1", objectId: "step-6b",
      revision: "new-rev", category: "input", label: "任务详情", body: "x",
      range: { start: 0, end: 1, totalBytes: 1, nextStart: null, complete: true } });
    if (url.pathname.endsWith("/commands") && init.method === "POST") {
      const body = JSON.parse(init.body); posts.push(body);
      if (body.input.action === "patch") {
        assert.equal(body.input.expectedWorkflowRevision, "wf-6");
        assert.equal(body.input.updateSteps[0].expectedContentRevision, "new-rev");
        return json({ schemaVersion: "collaboration-result-v1", operationId: body.operationId, outcome: "NO_CHANGE", code: "NO_CHANGE",
          objectId: "task-6b" });
      }
      assert.equal(body.input.action, "adopt-content");
      assert.equal(body.input.expectedWorkflowRevision, "wf-6");
      assert.equal(body.expected.control, "root-ctl");
      assert.deepEqual(body.input.placements, [{ placementId: "core", contentRevision: "new-rev" }]);
      adopted = true;
      return json({ schemaVersion: "collaboration-result-v1", operationId: body.operationId, outcome: "APPLIED", code: "APPLIED",
        objectId: "task-6b", workflow: { revision: "wf-7", version: 7, role: "TASK", templateAdoptionRevision: null } });
    }
    throw new Error(`unexpected ${init.method} ${url}`);
  };
  const client = new XiezuoClient({ apiBase: base, organizationId: "org", accessToken: "token", fetch: fetchImpl, checkSchemaOnWrite: false });
  const value = await client.stepContent("step-6b", { input: "同内容" }, { syncPin: true, taskId: "task-6b" });
  assert.equal(posts.length, 2, "a no-op patch is followed by one explicit pin adoption");
  assert.equal(posts[0].input.action, "patch");
  assert.equal(posts[1].input.action, "adopt-content");
  assert.equal(value.operationId, posts[1].operationId);
  assert.equal(value.result.outcome, "APPLIED");
  assert.equal(value.contentRevision, "new-rev");
  assert.equal(value.pinBehind, false);
  assert.equal(value.pin.contentRevision, "new-rev");
  assert.deepEqual(value.warnings, []);
});

test("workflow adopt-content previews source-newer steps and sends explicit workflow and content CAS targets", async () => {
  const stepView = (placementId, objectId, name, contentRevision) => ({ placementId, parentPlacementId: null,
    pin: { objectId, contentRevision, workflowRevision: null },
    content: { objectId, contentRevision, name, categories: [] }, actions: ["READ", "EDIT"] });
  const oldWorkflow = { schemaVersion: "collaboration-workflow-read-v2", objectId: "task-8", revision: "wf-8", version: 8,
    role: "TASK", independentTask: true, guideVersion: "2026-12-17.1",
    steps: [stepView("a", "obj-a", "准备", "a-old"), stepView("b", "obj-b", "核验", "b-old"), stepView("c", "obj-c", "完成", "c-cur")],
    links: [], nextCursor: null, hasMoreVisible: false };
  const newWorkflow = { ...oldWorkflow, revision: "wf-9", version: 9,
    steps: [stepView("a", "obj-a", "准备", "a-cur"), stepView("b", "obj-b", "核验", "b-cur"), stepView("c", "obj-c", "完成", "c-cur")] };
  const contentAdoptions = [
    { workflowObjectId: "task-8", workflowRevision: "wf-8", placementId: "a", objectId: "obj-a",
      adoptedContentRevision: "a-old", currentContentRevision: "a-cur",
      state: "source-newer", changedFields: ["input"] },
    { workflowObjectId: "task-8", workflowRevision: "wf-8", placementId: "b", objectId: "obj-b",
      adoptedContentRevision: "b-old", currentContentRevision: "b-cur",
      state: "source-newer", changedFields: ["process", "output"] },
    { workflowObjectId: "task-8", workflowRevision: "wf-8", placementId: "c", objectId: "obj-c",
      adoptedContentRevision: "c-cur", currentContentRevision: "c-cur",
      state: "adopted", changedFields: [] },
    { workflowObjectId: "nested-workflow", workflowRevision: "nested-rev", placementId: "a", objectId: "obj-a",
      adoptedContentRevision: "n-old", currentContentRevision: "n-new",
      state: "source-newer", changedFields: ["input"] }];
  const states = { schemaVersion: "collaboration-workflow-progress-v2", objectId: "task-8", revision: "wf-8",
    headRevision: "wf-8", capturedAt: "2026-12-17T00:00:01.000Z",
    steps: [stepState("obj-a", "准备", "IN_PROGRESS"), stepState("obj-b", "核验"), stepState("obj-c", "完成")],
    contentAdoptions };
  const root = { id: "task-8", ownerObjectId: null, controlRevision: "root-ctl", contentRevision: "root-c" };
  const calls = [], posts = [];
  let adopted = false;
  const fetchImpl = async (input, init) => {
    const url = new URL(input); calls.push(`${init.method} ${url.pathname}${url.search}`);
    if (url.pathname.endsWith("/objects/task-8/workflow")) {
      const revision = url.searchParams.get("revision");
      if (revision === "wf-9" || (adopted && revision === null)) return json(newWorkflow);
      if (revision === "wf-7") return json({ ...oldWorkflow, revision: "wf-7", version: 7 });
      return json(oldWorkflow);
    }
    if (url.pathname.endsWith("/objects/task-8/workflow-progress")) {
      return json(url.searchParams.get("revision") === "wf-7" ? { ...states, revision: "wf-7", headRevision: "wf-8" } : states);
    }
    if (url.pathname.endsWith("/objects/task-8") && init.method === "GET") return json(root);
    if (url.pathname.endsWith("/commands") && init.method === "POST") {
      const body = JSON.parse(init.body); posts.push(body);
      assert.equal(body.kind, "workflow");
      assert.equal(body.input.action, "adopt-content");
      assert.equal(body.input.expectedWorkflowRevision, "wf-8");
      assert.equal(body.expected.control, "root-ctl");
      assert.deepEqual(body.input.placements, [
        { placementId: "a", contentRevision: "a-cur" }, { placementId: "b", contentRevision: "b-cur" }]);
      assert.equal(body.input.note, "显式采纳");
      adopted = true;
      return json({ schemaVersion: "collaboration-result-v1", operationId: body.operationId, outcome: "APPLIED", code: "APPLIED",
        workflow: { revision: "wf-9", version: 9, role: "TASK", templateAdoptionRevision: null },
        updatedSteps: [{ placementId: "a", objectId: "obj-a", contentRevision: "a-cur", workflowRevision: null },
          { placementId: "b", objectId: "obj-b", contentRevision: "b-cur", workflowRevision: null }] });
    }
    throw new Error(`unexpected ${init.method} ${url}`);
  };
  const client = new XiezuoClient({ apiBase: base, organizationId: "org", accessToken: "token", fetch: fetchImpl, checkSchemaOnWrite: false });

  const plan = await client.planWorkflowContentAdoption("task-8", { all: true });
  assert.equal(posts.length, 0, "the preview path performs reads only");
  assert.equal(plan.expectedWorkflowRevision, "wf-8");
  assert.equal(plan.headRevision, "wf-8");
  assert.equal(plan.expected.control, "root-ctl");
  assert.deepEqual(plan.selected.map(item => item.placementId), ["a", "b"]);
  assert.deepEqual(plan.selected.map(item => item.name), ["准备", "核验"]);
  assert.deepEqual(plan.selected[0].changedFields, ["input"]);
  assert.deepEqual(plan.selected[1].changedFields, ["process", "output"]);
  assert.equal(plan.contentAdoptions.length, 3);
  assert.equal(plan.selected.length, 2, "preview and --all only target placements of the expected root workflow revision");

  const onlyB = await client.planWorkflowContentAdoption("task-8", { placementIds: ["b"] });
  assert.deepEqual(onlyB.selected.map(item => item.placementId), ["b"]);
  await assert.rejects(client.planWorkflowContentAdoption("task-8", { all: true, expectedWorkflowRevision: "wf-7" }),
    error => error.code === "WORKFLOW_CONFLICT" && error.status === 409);
  await assert.rejects(client.planWorkflowContentAdoption("task-8", { placementIds: ["missing"], expectedWorkflowRevision: "wf-8" }),
    error => error.code === "WORKFLOW_STEP_NOT_FOUND");
  await assert.rejects(client.planWorkflowContentAdoption("task-8", {}), error => error.code === "ARGUMENT_ERROR");
  assert.equal(posts.length, 0, "invalid previews never send a write");

  const result = await client.adoptWorkflowContent("task-8",
    plan.selected.map(item => ({ placementId: item.placementId, contentRevision: item.currentContentRevision })),
    { expectedWorkflowRevision: plan.expectedWorkflowRevision, note: "显式采纳" });
  assert.equal(posts.length, 1);
  assert.equal(result.result.outcome, "APPLIED");
  assert.equal(result.workflow.revision, "wf-9");
  assert.equal(result.workflow.version, 9);
  assert.equal(result.workflow.steps.find(step => step.placementId === "a").pin.contentRevision, "a-cur");
  assert.equal(result.workflow.steps.find(step => step.placementId === "b").pin.contentRevision, "b-cur");
  assert.equal(result.workflow.steps.find(step => step.placementId === "c").pin.contentRevision, "c-cur");
});

test("UNKNOWN write errors keep the original operationId and can query the original operation without retrying", async () => {
  let posts = 0; const operations = [];
  const object = { id: "step-7", name: "不确定写入", contentRevision: "content-7", controlRevision: "control-7", status: "WAITING",
    defaults, progress: "", progressUpdatedAt: null, archived: false, deleted: false, actions: ["READ", "PROGRESS"], ownerObjectId: null };
  const fetchImpl = async (input, init) => {
    const url = new URL(input);
    if (url.pathname.endsWith("/objects/step-7")) return json(object);
    if (url.pathname.endsWith("/commands") && init.method === "POST") { posts++; throw new TypeError("connection reset after send"); }
    if (url.pathname.includes("/operations/")) { operations.push(url.pathname); return json({ schemaVersion: "collaboration-operation-v1", outcome: "APPLIED", code: "APPLIED", operationId: url.pathname.split("/").at(-1) }); }
    throw new Error(`unexpected ${url}`);
  };
  const client = new XiezuoClient({ apiBase: base, organizationId: "org", accessToken: "token", fetch: fetchImpl, checkSchemaOnWrite: false });
  const error = await client.stepStart("step-7", "开始").then(() => null, value => value);
  assert.equal(error.code, "RESULT_UNKNOWN");
  assert.match(error.operationId, /^xinzhi-/u);
  assert.match(error.message, new RegExp(error.operationId));
  assert.equal(posts, 1, "network failure must not be retried with a fresh operationId");
  const original = await client.operation(error.operationId);
  assert.equal(original.operationId, error.operationId);
  assert(operations.at(-1).endsWith(error.operationId));
});


test("show restarts the whole snapshot when structure moved or the baseline expired", async () => {
  const revisions = ["wf-1", "wf-2", "wf-3"];
  let workflowCalls = 0, stateCalls = 0;
  const workflow = revision => ({ schemaVersion: "collaboration-workflow-read-v2", objectId: "task-8", revision,
    guideVersion: "2026-12-17.1", version: 1, role: "TASK", independentTask: true,
    root: { objectId: "task-8", contentRevision: "root-c", name: "任务", categories: [] }, rules: {}, adoption: null,
    steps: [], links: [], nextCursor: null, hasMoreVisible: false,
    capture: { id: "cap", capturedAt: "2026-12-17T00:00:00.000Z", cutoff: "x", usageCutoff: null }, coverage: {} });
  const state = (revision, headRevision = revision) => ({ schemaVersion: "collaboration-workflow-progress-v2", objectId: "task-8", revision,
    headRevision, capturedAt: "2026-12-17T00:00:01.000Z", steps: [] });
  const root = { id: "task-8", name: "任务", status: "WAITING", defaults, contentRevision: "root-c", controlRevision: "ctl",
    progress: "", progressUpdatedAt: null, archived: false, deleted: false, actions: ["READ"] };
  const fetchImpl = async (input) => {
    const url = new URL(input);
    if (url.pathname.endsWith("/objects/task-8/workflow")) {
      const current = revisions[Math.min(workflowCalls, 2)]; workflowCalls++;
      return json(workflow(current));
    }
    if (url.pathname.endsWith("/objects/task-8/workflow-progress")) {
      const index = stateCalls++;
      if (index === 0) return json(state("wf-1", "wf-2")); // structured moved while reading
      if (index === 1) return json({ error: { code: "BASELINE_RESET_REQUIRED" } }, 410);
      return json(state("wf-3"));
    }
    if (url.pathname.endsWith("/objects/task-8")) return json(root);
    throw new Error(`unexpected ${url}`);
  };
  const client = new XiezuoClient({ apiBase: base, organizationId: "org", accessToken: "token", fetch: fetchImpl });
  const value = await client.show("task-8");
  assert.equal(value.workflow.revision, "wf-3");
  assert.equal(value.workflow.rootContentRevision, "root-c");
  assert.equal(workflowCalls, 3);
  assert.equal(stateCalls, 3);
});

test("CLI workflow adopt --create-steps builds createSteps from template placements using only task and scope, previews then confirms", async () => {
  const { createServer } = await import("node:http");
  const { writeFileSync } = await import("node:fs");
  const schemaText = JSON.stringify({ schemaVersion: "cli-adopt-test", definitions: {} });
  const digest = createHash("sha256").update(schemaText, "utf8").digest("hex");
  const requests = [];
  let confirmCount = 0;
  const taskWorkflowBefore = { schemaVersion: "collaboration-workflow-read-v1", objectId: "task-1", revision: "wf-task-1",
    root: { objectId: "task-1", contentRevision: "root-c1", name: "既有任务" }, steps: [], links: [] };
  const templateWorkflow = { schemaVersion: "collaboration-workflow-read-v1", objectId: "tpl-1", revision: "wf-tpl-1",
    root: { objectId: "tpl-1", contentRevision: "tpl-c1", name: "内联步骤模板" },
    steps: [
      { placementId: "phase", parentPlacementId: null, pin: { objectId: "tpl-phase", contentRevision: "tpl-phase-c", workflowRevision: null },
        content: { objectId: "tpl-phase", contentRevision: "tpl-phase-c", name: "模板阶段", currentName: "阶段展示名", summary: "阶段摘要" }, actions: [] },
      { placementId: "core", parentPlacementId: "phase", pin: { objectId: "tpl-core", contentRevision: "tpl-core-c", workflowRevision: null },
        content: { objectId: "tpl-core", contentRevision: "tpl-core-c", name: "核心步骤", summary: null }, actions: [] },
    ], links: [] };
  const taskWorkflowAfter = { schemaVersion: "collaboration-workflow-read-v1", objectId: "task-1", revision: "wf-task-2",
    root: { objectId: "task-1", contentRevision: "root-c1", name: "既有任务" },
    steps: [
      { placementId: "phase", parentPlacementId: null, pin: { objectId: "cob-phase-new", contentRevision: "crv-phase", workflowRevision: null },
        content: { objectId: "cob-phase-new", contentRevision: "crv-phase", name: "阶段展示名", summary: "阶段摘要" }, actions: [] },
      { placementId: "core", parentPlacementId: "phase", pin: { objectId: "cob-core-new", contentRevision: "crv-core", workflowRevision: null },
        content: { objectId: "cob-core-new", contentRevision: "crv-core", name: "核心步骤", summary: null }, actions: [] },
    ], links: [] };
  let origin = "";
  const server = createServer(async (request, response) => {
    let raw = "";
    for await (const chunk of request) raw += chunk;
    requests.push({ method: request.method, url: request.url, body: raw ? JSON.parse(raw) : null });
    response.setHeader("content-type", "application/json");
    const url = new URL(request.url, origin);
    if (url.pathname === "/api/collaboration/v1/capabilities") {
      response.end(JSON.stringify({ schemaVersion: "cli-adopt-test", commandSchemaVersion: "v1", schemaUrl: "/schema", schemaDigest: digest,
        writebackGuide: { version: "2026-12-20.1", summary: "s", content: "guide", fieldHints: { task: hints, step: hints },
          lifecycleHints: { start: "开始", update: "更新", complete: "完成" } }, actions: [], limits: {} }));
    } else if (url.pathname === "/api/collaboration/v1/schema") {
      response.end(schemaText);
    } else if (request.method === "GET" && url.pathname === "/api/collaboration/v1/objects/task-1") {
      response.end(JSON.stringify({ id: "task-1", contentRevision: "root-c1", controlRevision: "root-ctl-1", ownerObjectId: null }));
    } else if (request.method === "GET" && url.pathname === "/api/collaboration/v1/objects/task-1/workflow") {
      response.end(JSON.stringify(url.searchParams.get("revision") === "wf-task-2" ? taskWorkflowAfter : taskWorkflowBefore));
    } else if (request.method === "GET" && url.pathname === "/api/collaboration/v1/objects/tpl-1/workflow") {
      response.end(JSON.stringify(templateWorkflow));
    } else if (request.method === "POST" && url.pathname === "/api/collaboration/v1/commands") {
      const command = JSON.parse(raw);
      if (command.input?.preview === true) {
        response.end(JSON.stringify({ schemaVersion: "collaboration-result-v1", operationId: command.operationId,
          outcome: "NO_CHANGE", code: "ADOPTION_PREVIEW", reference: "preview-token-cli",
          adoptionPreview: { schemaVersion: "collaboration-workflow-ownership-preview", structureMode: "APPLY", wouldCreateSteps: 2,
            warnings: [{ code: "STEP_NOT_OWNED", objectId: "cob-old", placementId: "legacy", message: "旧步骤是顶层独立任务" }],
            steps: { added: [{ placementId: "phase" }, { placementId: "core" }], removed: [], changed: [], reordered: false },
            links: { added: [], removed: [], changed: [] }, rulesChanged: false, fieldHintsChanged: false, rootPlanChanged: false,
            routingChanged: false, previewDigest: "digest", previewToken: "preview-token-cli" } }));
        return;
      }
      confirmCount += 1;
      response.end(JSON.stringify({ schemaVersion: "collaboration-result-v1", operationId: command.operationId,
        outcome: "APPLIED", code: "APPLIED", workflow: { revision: "wf-task-2", version: 2, role: "TASK", templateAdoptionRevision: null },
        createdSteps: [{ placementId: "phase", objectId: "cob-phase-new", contentRevision: "crv-phase" },
          { placementId: "core", objectId: "cob-core-new", contentRevision: "crv-core" }], warnings: [] }));
    } else {
      response.statusCode = 404;
      response.end(JSON.stringify({ error: { code: "NOT_FOUND" } }));
    }
  });
  await new Promise((resolve, reject) => { server.once("error", reject); server.listen(0, "127.0.0.1", resolve); });
  origin = `http://127.0.0.1:${server.address().port}`;
  const apiBase = `${origin}/api/collaboration/v1`;
  try {
    const home = mkdtempSync(join(tmpdir(), "xinzhi-cli-adopt-"));
    writeFileSync(join(home, "config.json"), JSON.stringify({ apiBase, organizationId: "org-adopt", clientId: "xinzhi-cli",
      schemaDigests: { [apiBase]: digest } }));
    writeFileSync(join(home, "credentials.json"), JSON.stringify({ version: 1, credentials: { [apiBase]: {
      apiBase, accessToken: "cli-access-token", clientId: "xinzhi-cli", resource: `${origin}/api/collaboration`,
      refreshToken: "unused", expiresAt: Date.now() + 3600_000, tokenEndpoint: `${origin}/token` } } }));
    const cli = fileURLToPath(new URL("../src/cli.ts", import.meta.url));
    const cwd = fileURLToPath(new URL("../../..", import.meta.url));
    const runCli = async args => {
      const child = spawn(process.execPath, ["--import", "tsx", cli, ...args], { cwd,
        env: { ...process.env, XINZHI_CLI_HOME: home, TSX_TSCONFIG_PATH: fileURLToPath(new URL("../tsconfig.json", import.meta.url)),
          XINZHI_API_BASE: "", XINZHI_ORG_ID: "" }, stdio: ["ignore", "pipe", "pipe"] });
      let stdout = "", stderr = "";
      child.stdout.on("data", chunk => { stdout += chunk; });
      child.stderr.on("data", chunk => { stderr += chunk; });
      const code = await new Promise(resolve => child.on("close", resolve));
      assert.equal(code, 0, stderr);
      return { stdout, stderr };
    };
    const first = await runCli(["xiezuo", "workflow", "adopt", "--task", "task-1", "--template", "tpl-1",
      "--create-steps", "--scope", "task-1", "--json"]);
    const payload = JSON.parse(first.stdout);
    assert.equal(payload.outcome, "APPLIED");
    assert.equal(payload.workflowView.revision, "wf-task-2");
    const posts = requests.filter(item => item.method === "POST");
    assert.equal(posts.length, 2, "default adopt previews and then confirms");
    assert.equal(confirmCount, 1);
    const previewCommand = posts[0].body, confirmCommand = posts[1].body;
    assert.equal(previewCommand.kind, "workflow");
    assert.equal(previewCommand.target, "task-1");
    assert.equal(previewCommand.expected.control, "root-ctl-1");
    assert.equal(previewCommand.input.action, "adopt");
    assert.equal(previewCommand.input.preview, true);
    assert.deepEqual(previewCommand.input.template, { objectId: "tpl-1", contentRevision: "tpl-c1", workflowRevision: "wf-tpl-1" });
    assert.equal(previewCommand.input.expectedWorkflowRevision, "wf-task-1");
    assert.equal(previewCommand.input.structureMode, "APPLY");
    assert.deepEqual(previewCommand.input.scopeObjectIds, ["task-1"]);
    assert.deepEqual(previewCommand.input.mappings, [{ templateObjectId: "tpl-1", taskObjectId: "task-1",
      contentRevision: "root-c1", workflowRevision: null }]);
    assert.deepEqual(previewCommand.input.createSteps, [
      { placementId: "phase", parentPlacementId: null, name: "阶段展示名", summary: "阶段摘要" },
      { placementId: "core", parentPlacementId: "phase", name: "核心步骤", summary: null },
    ], "CLI derives createSteps from template placements without hand-written mappings or new objects");
    assert.equal(confirmCommand.input.preview, undefined);
    assert.equal(confirmCommand.input.previewToken, "preview-token-cli");
    assert.deepEqual(confirmCommand.input.createSteps, previewCommand.input.createSteps);
    assert.equal(requests.filter(item => item.method === "GET" && item.url.includes("/objects/tpl-1/workflow")).length, 1);

    // --preview stops after the server preview and surfaces wouldCreateSteps/warnings without a confirm POST.
    const beforePreview = requests.length;
    const previewOnly = await runCli(["xiezuo", "workflow", "adopt", "--task", "task-1", "--template", "tpl-1",
      "--create-steps", "--scope", "task-1", "--preview", "--json"]);
    const previewPayload = JSON.parse(previewOnly.stdout);
    assert.equal(previewPayload.code, "ADOPTION_PREVIEW");
    assert.equal(previewPayload.adoptionPreview.wouldCreateSteps, 2);
    assert.equal(previewPayload.adoptionPreview.warnings[0].code, "STEP_NOT_OWNED");
    const previewPosts = requests.slice(beforePreview).filter(item => item.method === "POST");
    assert.equal(previewPosts.length, 1);
    assert.equal(previewPosts[0].body.input.preview, true);
    assert.equal(confirmCount, 1, "--preview never confirms");

    // Explicit mappings for existing steps are honored; --create-steps only fills the remaining unmapped template placements.
    const adoptFile = join(home, "adopt-existing.json");
    writeFileSync(adoptFile, JSON.stringify({ mappings: [
      { templateObjectId: "tpl-1", taskObjectId: "task-1", contentRevision: "root-c1", workflowRevision: null },
      { templateObjectId: "tpl-phase", taskObjectId: "cob-existing-phase", contentRevision: "crv-existing-phase", workflowRevision: null },
    ] }));
    const beforeDryRun = requests.length;
    const dryRun = await runCli(["xiezuo", "workflow", "adopt", "--task", "task-1", "--template", "tpl-1",
      "--file", adoptFile, "--create-steps", "--scope", "task-1", "--dry-run", "--json"]);
    const dryPayload = JSON.parse(dryRun.stdout);
    assert.equal(dryPayload.dryRun, true);
    assert.equal(requests.slice(beforeDryRun).some(item => item.method === "POST"), false, "dry-run never writes");
    assert.deepEqual(dryPayload.command.input.createSteps, [
      { placementId: "core", parentPlacementId: "phase", name: "核心步骤", summary: null },
    ], "existing mapped template steps are not guessed or auto-created");
    assert(dryPayload.command.input.mappings.some(mapping => mapping.templateObjectId === "tpl-phase" && mapping.taskObjectId === "cob-existing-phase"));
  } finally { await new Promise(resolve => server.close(resolve)); }
});

test("CLI help names the workflow adopt --create-steps convenience", () => {
  const cli = fileURLToPath(new URL("../src/cli.ts", import.meta.url));
  const cwd = fileURLToPath(new URL("../../..", import.meta.url));
  const result = spawnSync(process.execPath, ["--import", "tsx", cli, "xiezuo", "help"], { cwd, encoding: "utf8",
    env: { ...process.env, TSX_TSCONFIG_PATH: fileURLToPath(new URL("../tsconfig.json", import.meta.url)) } });
  assert.equal(result.status, 0, result.stderr);
  assert(result.stdout.includes("workflow adopt") && result.stdout.includes("--create-steps"));
});

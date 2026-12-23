import test from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { spawn } from "node:child_process";
import {
  collectInputSchemaReferences, collectUnsupportedInputSchemaKeywords, describeOperationInputSchema,
  resolveInputSchemaRef, resolveJsonPointer, validateInputSchema,
} from "../src/input-schema.ts";

const schemaDocument = {
  schemaVersion: "collaboration-json-schema-v1",
  description: "fixture for api describe / dry-run schema tests",
  $schema: "https://json-schema.org/draft/2020-12/schema",
  command: { oneOf: [{ $ref: "#/$defs/commandCreate" }, { $ref: "#/$defs/commandEdit" }] },
  queries: {
    type: "object",
    additionalProperties: false,
    required: ["workflowDirectory", "source"],
    properties: {
      workflowDirectory: { $ref: "#/$defs/workflowDirectory" },
      source: { $ref: "#/$defs/source" },
    },
  },
  $defs: {
    stringList: { type: "array", minItems: 1, maxItems: 2, items: { type: "string", minLength: 1 } },
    perspective: {
      type: "object", additionalProperties: false, required: ["scope"],
      properties: { scope: { enum: ["ALL", "MINE"] } },
    },
    workflowDirectory: {
      type: "object", additionalProperties: false,
      properties: {
        limit: { type: "string", pattern: "^(?:[1-9]|[1-9][0-9]|1[0-9]{2}|200)$" },
        role: { type: "string", enum: ["TASK", "TEMPLATE"], default: "TASK" },
        query: { type: "string", maxLength: 16 },
        management: { type: "string", enum: ["all", "active", "archived"], default: "all" },
        templateIds: { anyOf: [{ type: "string", maxLength: 20 }, { $ref: "#/$defs/stringList" }] },
        perspective: { $ref: "#/$defs/perspective" },
        includeArchived: { type: "string", enum: ["true", "false"] },
      },
    },
    source: {
      type: "object", additionalProperties: false,
      properties: {
        revision: { type: "string", minLength: 1, maxLength: 12 },
        category: { enum: ["input", "process", "output"] },
        start: { type: "string", pattern: "^(?:0|[1-9][0-9]*)$" },
        length: { type: "string", pattern: "^[1-9][0-9]*$" },
      },
    },
    commandCreate: {
      type: "object", additionalProperties: false,
      required: ["schemaVersion", "operationId", "idempotencyKey", "kind", "input"],
      properties: {
        schemaVersion: { const: "collaboration-command-v1" },
        operationId: { type: "string", minLength: 1 },
        idempotencyKey: { type: "string", minLength: 1 },
        kind: { const: "create" },
        target: { type: "string" },
        input: {
          type: "object", additionalProperties: false, required: ["name"],
          properties: { name: { type: "string", minLength: 1 }, body: { type: "string" } },
        },
      },
    },
    commandEdit: {
      type: "object", additionalProperties: false,
      required: ["schemaVersion", "operationId", "idempotencyKey", "kind", "input"],
      properties: {
        schemaVersion: { const: "collaboration-command-v1" },
        operationId: { type: "string", minLength: 1 },
        idempotencyKey: { type: "string", minLength: 1 },
        kind: { const: "edit" },
        target: { type: "string" },
        input: {
          type: "object", additionalProperties: false, required: ["body"],
          properties: {
            body: { type: "string", minLength: 1 },
            ranges: {
              type: "array", maxItems: 2,
              items: {
                type: "object", additionalProperties: false, required: ["start", "end"],
                properties: {
                  start: { type: "integer", minimum: 0 }, end: { type: "integer", minimum: 0 },
                  replacement: { type: "string" },
                },
              },
            },
          },
        },
      },
    },
  },
};

function fixtureOperation(operationId, overrides = {}) {
  return {
    operationId,
    title: `fixture ${operationId}`,
    kind: "read",
    group: { id: "fixture", title: "Fixture" },
    http: { method: "GET", path: "/fixture", pathParams: [] },
    mcpTools: [`fixture_${operationId}`],
    requiresScopes: ["collaboration:read:v2"],
    readOnly: true,
    inputTransport: "query",
    inputSchemaRef: null,
    schemaRef: "/schema",
    inputGuide: "input guide",
    outputGuide: "output guide",
    permissionGuide: "permission guide",
    recoveryGuide: "recovery guide",
    pagination: "pagination guide",
    idempotency: "idempotency guide",
    sideEffects: "side effects guide",
    deprecated: false,
    replacedBy: null,
    note: null,
    example: { method: "GET", path: "/fixture", input: {} },
    ...overrides,
  };
}

function fixtureCatalog() {
  const operations = [
    fixtureOperation("collaboration_workflow_directory", {
      title: "Task list", http: { method: "GET", path: "/workflow-directory", pathParams: [] },
      inputSchemaRef: "/schema#/queries/properties/workflowDirectory",
    }),
    fixtureOperation("collaboration_source", {
      title: "Source range", http: { method: "GET", path: "/objects/:id/source", pathParams: ["id"] },
      inputSchemaRef: "/schema#/queries/properties/source",
    }),
    fixtureOperation("collaboration_command", {
      title: "Generic command", kind: "action", http: { method: "POST", path: "/commands", pathParams: [] },
      readOnly: false, inputTransport: "body", inputSchemaRef: "/schema#/command",
      requiresScopes: ["collaboration:read:v2", "collaboration:write:v2"],
      example: { method: "POST", path: "/commands", input: {} },
    }),
    fixtureOperation("collaboration_capabilities", {
      title: "Capabilities", http: { method: "GET", path: "/capabilities", pathParams: [] },
    }),
  ];
  return {
    schemaVersion: "collaboration-operations-catalog-v1",
    catalogVersion: 1,
    schemaUrl: "/schema",
    coverage: {
      operationCount: operations.length, httpOperationCount: operations.length, mcpToolCount: operations.length,
      groups: 1, source: "fixture", inputSchemas: "partial: 3 of 4 ...", outputSchemas: "fixture", note: "fixture",
    },
    operations,
  };
}

async function createCliFixture() {
  const catalog = fixtureCatalog();
  const requests = [];
  const server = createServer(async (request, response) => {
    let raw = "";
    for await (const chunk of request) raw += chunk;
    const url = new URL(request.url, "http://127.0.0.1");
    let body = null;
    if (raw) { try { body = JSON.parse(raw); } catch { body = raw; } }
    requests.push({ method: request.method, pathname: url.pathname, query: Object.fromEntries(url.searchParams), body });
    response.setHeader("content-type", "application/json");
    if (url.pathname === "/api/collaboration/v1/operations-catalog") {
      response.end(JSON.stringify(catalog));
    } else if (url.pathname === "/api/collaboration/v1/schema") {
      response.end(JSON.stringify(schemaDocument));
    } else if (url.pathname === "/api/collaboration/v1/workflow-directory") {
      response.end(JSON.stringify({ items: [], nextCursor: null }));
    } else if (url.pathname.startsWith("/api/collaboration/v1/objects/")) {
      response.end(JSON.stringify({ objectId: "obj-1" }));
    } else if (url.pathname === "/api/collaboration/v1/commands") {
      response.end(JSON.stringify({ operationId: "unexpected-real-command", outcome: "APPLIED" }));
    } else if (url.pathname === "/api/collaboration/v1/capabilities") {
      response.end(JSON.stringify({ schemaVersion: "fixture" }));
    } else {
      response.statusCode = 404;
      response.end(JSON.stringify({ error: { code: "NOT_FOUND" } }));
    }
  });
  await new Promise((resolve, reject) => { server.once("error", reject); server.listen(0, "127.0.0.1", resolve); });
  const origin = `http://127.0.0.1:${server.address().port}`;
  const apiBase = `${origin}/api/collaboration/v1`;
  const home = mkdtempSync(join(tmpdir(), "xinzhi-cli-api-schema-"));
  writeFileSync(join(home, "config.json"), JSON.stringify({
    apiBase, organizationId: "org-schema-test", clientId: "xinzhi-cli",
  }));
  writeFileSync(join(home, "credentials.json"), JSON.stringify({ version: 1, credentials: { [apiBase]: {
    apiBase, accessToken: "cli-access-token", clientId: "xinzhi-cli", resource: `${origin}/api/collaboration`,
    refreshToken: "unused", expiresAt: Date.now() + 3_600_000, tokenEndpoint: `${origin}/token`,
  } } }));
  const cli = fileURLToPath(new URL("../src/cli.ts", import.meta.url));
  const cwd = fileURLToPath(new URL("../../..", import.meta.url));
  const run = async (args) => {
    const child = spawn(process.execPath, ["--import", "tsx", cli, ...args], {
      cwd,
      env: {
        ...process.env, XINZHI_CLI_HOME: home, XINZHI_API_BASE: "", XINZHI_ORG_ID: "",
        TSX_TSCONFIG_PATH: fileURLToPath(new URL("../tsconfig.json", import.meta.url)),
      },
      stdio: ["ignore", "pipe", "pipe"],
    });
    let stdout = "", stderr = "";
    child.stdout.on("data", chunk => { stdout += chunk; });
    child.stderr.on("data", chunk => { stderr += chunk; });
    const status = await new Promise(resolve => child.on("close", resolve));
    return { status, stdout, stderr };
  };
  const writeInput = (name, value) => {
    const path = join(home, name);
    writeFileSync(path, JSON.stringify(value));
    return path;
  };
  return {
    requests, home, apiBase, writeInput, run,
    close: async () => { await new Promise(resolve => server.close(resolve)); },
    count: suffix => requests.filter(request => request.pathname.endsWith(suffix)).length,
  };
}

test("validateInputSchema covers $ref/$defs, objects, arrays, scalars and combinators with stable paths", () => {
  const schema = {
    $schema: "https://json-schema.org/draft/2020-12/schema",
    $defs: {
      tag: { type: "string", minLength: 2, maxLength: 4, pattern: "^[a-z]+$" },
      payload: {
        type: "object", additionalProperties: false, required: ["name"],
        properties: {
          name: { type: "string" },
          tags: { type: "array", items: { $ref: "#/$defs/tag" }, minItems: 1, maxItems: 2 },
          score: { type: "integer", minimum: 1, maximum: 10 },
        },
      },
    },
    oneOf: [
      {
        type: "object", additionalProperties: false, required: ["kind", "payload"],
        properties: { kind: { const: "a" }, payload: { $ref: "#/$defs/payload" } },
      },
      {
        type: "object", additionalProperties: false, required: ["kind", "note"],
        properties: { kind: { const: "b" }, note: { type: "string", minLength: 1 } },
      },
    ],
  };
  assert.deepEqual(validateInputSchema(schema, { kind: "a", payload: { name: "x", tags: ["ab"], score: 5 } }), []);
  assert.deepEqual(validateInputSchema(schema, { kind: "b", note: "n" }), []);
  const issues = validateInputSchema(schema, {
    kind: "a", payload: { tags: ["X", "ab", "cd"], score: 11, extra: true },
  });
  const summary = issues.map(issue => `${issue.path}:${issue.keyword}`);
  for (const expected of [
    "/payload/name:required", "/payload/tags/0:pattern", "/payload/tags:maxItems",
    "/payload/score:maximum", "/payload/extra:additionalProperties",
  ]) assert.ok(summary.includes(expected), `missing ${expected} in ${summary.join(", ")}`);
  assert.ok(issues.some(issue => issue.keyword === "oneOf" && /最接近的分支问题：\/payload\/name/u.test(issue.message)));

  const scalarSchema = {
    type: "object", additionalProperties: false,
    required: ["nullable", "choice", "pair"],
    properties: {
      nullable: { type: ["string", "null"] },
      choice: { anyOf: [{ enum: ["one", "two"] }, { type: "integer", minimum: 10 }] },
      pair: { type: "array", prefixItems: [{ type: "string" }, { type: "number" }], items: false, maxItems: 2 },
      all: { allOf: [{ type: "number", exclusiveMinimum: 0 }, { type: "number", exclusiveMaximum: 5 }] },
      step: { type: "integer", multipleOf: 5 },
      unique: { type: "array", uniqueItems: true, items: { type: "string" } },
      dict: { type: "object", propertyNames: { pattern: "^[a-z]+$" }, additionalProperties: { type: "integer" } },
    },
  };
  assert.deepEqual(validateInputSchema(scalarSchema, {
    nullable: null, choice: 12, pair: ["x", 1.5], all: 2.5, step: 15, unique: ["a", "b"],
    dict: { ok: 1 },
  }), []);
  const scalarIssues = validateInputSchema(scalarSchema, {
    nullable: 7, choice: 3, pair: ["x", 1, true], all: 9, step: 7, unique: ["a", "a"], dict: { BAD: "x" },
  }).map(issue => `${issue.path}:${issue.keyword}`);
  for (const expected of [
    "/nullable:type", "/choice:anyOf", "/pair:maxItems", "/pair/2:false", "/all:exclusiveMaximum",
    "/step:multipleOf", "/unique:uniqueItems", "/dict/BAD:pattern", "/dict/BAD:type",
  ]) assert.ok(scalarIssues.includes(expected), `missing ${expected} in ${scalarIssues.join(", ")}`);
  assert.deepEqual(validateInputSchema(false, "anything").map(issue => issue.keyword), ["false"]);
});

test("validateInputSchema terminates on recursive $defs and reports unresolvable refs instead of passing", () => {
  const recursive = {
    $defs: {
      node: {
        type: "object", additionalProperties: false, required: ["name"],
        properties: { name: { type: "string" }, child: { $ref: "#/$defs/node" } },
      },
    },
    $ref: "#/$defs/node",
  };
  assert.deepEqual(validateInputSchema(recursive, { name: "root", child: { name: "leaf" } }), []);
  const nestedIssues = validateInputSchema(recursive, {
    name: "root", child: { child: { name: "bad", extra: true } },
  });
  assert.ok(nestedIssues.some(issue => issue.path === "/child/name" && issue.keyword === "required"));
  assert.ok(nestedIssues.some(issue => issue.path === "/child/child/extra" && issue.keyword === "additionalProperties"));
  const broken = validateInputSchema({ $ref: "#/$defs/missing" }, {});
  assert.equal(broken[0]?.keyword, "$ref");
  assert.match(broken[0]?.message ?? "", /无法解析 \$ref/u);
});

test("describeOperationInputSchema resolves real pointers, bundles only reachable $defs, and never fabricates a schema", () => {
  const included = describeOperationInputSchema({
    operationId: "fixture", inputSchemaRef: "/schema#/queries/properties/workflowDirectory",
  }, schemaDocument);
  assert.equal(included.inputSchemaStatus, "INCLUDED");
  assert.equal(included.inputSchema.$schema, "https://json-schema.org/draft/2020-12/schema");
  assert.equal(included.inputSchema.$ref, "#/$defs/workflowDirectory");
  assert.deepEqual(Object.keys(included.inputSchema.$defs).sort(), ["perspective", "stringList", "workflowDirectory"]);
  assert.match(included.inputSchemaNote, /服务器当前校验仍是最终权威/u);
  for (const ref of collectInputSchemaReferences(included.inputSchema)) {
    assert.ok(ref.startsWith("#/$defs/"));
    resolveJsonPointer(included.inputSchema, ref.slice(1));
  }
  assert.deepEqual(collectUnsupportedInputSchemaKeywords(included.inputSchema), []);
  const command = describeOperationInputSchema({ operationId: "command", inputSchemaRef: "/schema#/command" }, schemaDocument);
  assert.equal(command.inputSchemaStatus, "INCLUDED");
  assert.equal(command.inputSchema.oneOf.length, 2);
  assert.ok(command.inputSchema.$defs.commandCreate && command.inputSchema.$defs.commandEdit);

  const missing = describeOperationInputSchema({ operationId: "capabilities", inputSchemaRef: null }, schemaDocument);
  assert.equal(missing.inputSchemaStatus, "NOT_AVAILABLE");
  assert.equal(missing.inputSchema, null);
  assert.match(missing.inputSchemaNote, /不提供逐操作的输入 JSON Schema/u);
  assert.throws(() => resolveInputSchemaRef(schemaDocument, "/schema#/queries/workflowDirectory"),
    error => error.code === "INPUT_SCHEMA_REF_UNRESOLVED");
  assert.throws(() => describeOperationInputSchema({
    operationId: "legacy", inputSchemaRef: "/schema#/queries/workflowDirectory",
  }, schemaDocument), error => error.code === "INPUT_SCHEMA_REF_UNRESOLVED");
  assert.throws(() => describeOperationInputSchema({
    operationId: "no-document", inputSchemaRef: "/schema#/command",
  }), error => error.code === "INPUT_SCHEMA_UNAVAILABLE");
});

test("api describe resolves INCLUDED schemas and keeps NOT_AVAILABLE operations explicit", async () => {
  const fixture = await createCliFixture();
  try {
    const included = await fixture.run(["api", "describe", "collaboration_workflow_directory", "--json"]);
    assert.equal(included.status, 0, included.stderr);
    const includedPayload = JSON.parse(included.stdout);
    assert.equal(includedPayload.inputSchemaStatus, "INCLUDED");
    assert.equal(includedPayload.inputSchemaRef, "/schema#/queries/properties/workflowDirectory");
    assert.equal(includedPayload.inputSchema.$ref, "#/$defs/workflowDirectory");
    assert.ok(includedPayload.inputSchema.$defs && Object.keys(includedPayload.inputSchema.$defs).length > 0);
    assert.equal(includedPayload.title, "Task list");
    assert.equal(includedPayload.inputGuide, "input guide");
    assert.equal(fixture.count("/schema"), 1);
    assert.equal(fixture.count("/workflow-directory"), 0);

    const noSchema = await fixture.run(["api", "describe", "collaboration_capabilities", "--json"]);
    assert.equal(noSchema.status, 0, noSchema.stderr);
    const noSchemaPayload = JSON.parse(noSchema.stdout);
    assert.equal(noSchemaPayload.inputSchemaStatus, "NOT_AVAILABLE");
    assert.equal(noSchemaPayload.inputSchema, null);
    assert.equal(noSchemaPayload.inputSchemaRef, null);
    assert.match(noSchemaPayload.inputSchemaNote, /不提供逐操作的输入 JSON Schema/u);
    assert.equal(fixture.count("/schema"), 1, "no schema fetch when the operation has no pointer");
    assert.equal(fixture.count("/capabilities"), 0);

    const command = await fixture.run(["api", "describe", "collaboration_command", "--json"]);
    assert.equal(command.status, 0, command.stderr);
    const commandPayload = JSON.parse(command.stdout);
    assert.equal(commandPayload.inputSchemaStatus, "INCLUDED");
    assert.equal(commandPayload.inputSchema.oneOf.length, 2);
    assert.ok(commandPayload.inputSchema.$defs.commandCreate);
  } finally { await fixture.close(); }
});

test("api call --dry-run validates serialized query and path-stripped input without sending the operation", async () => {
  const fixture = await createCliFixture();
  try {
    const validInput = fixture.writeInput("directory-valid.json", { limit: 50, role: "TASK" });
    const valid = await fixture.run(["api", "call", "collaboration_workflow_directory", "--input", validInput, "--dry-run", "--json"]);
    assert.equal(valid.status, 0, valid.stderr);
    const payload = JSON.parse(valid.stdout);
    assert.equal(payload.dryRun, true);
    assert.equal(payload.operationId, "collaboration_workflow_directory");
    assert.equal(payload.method, "GET");
    assert.equal(payload.path, "/workflow-directory");
    assert.deepEqual(payload.query, { limit: "50", role: "TASK" });
    assert.equal(payload.schemaValidated, true);
    assert.equal(payload.schemaValidation.status, "VALIDATED");
    assert.equal(payload.schemaValidation.transport, "query");
    assert.equal(payload.schemaValidation.inputSchemaRef, "/schema#/queries/properties/workflowDirectory");
    assert.equal(payload.note, "dry-run：未发送请求。");
    assert.equal(fixture.count("/workflow-directory"), 0, "dry-run never sends the operation");

    const invalidInput = fixture.writeInput("directory-invalid.json", { limit: 500, role: "NOPE", bogus: true });
    const invalid = await fixture.run(["api", "call", "collaboration_workflow_directory", "--input", invalidInput, "--dry-run", "--json"]);
    assert.equal(invalid.status, 1);
    assert.equal(invalid.stdout, "");
    const invalidPayload = JSON.parse(invalid.stderr).error;
    assert.equal(invalidPayload.code, "DRY_RUN_SCHEMA_INVALID");
    assert.match(invalidPayload.message, /dry-run 输入未通过 JSON Schema 校验/u);
    assert.match(invalidPayload.message, /\/limit/u);
    assert.equal(invalidPayload.details.operationId, "collaboration_workflow_directory");
    assert.equal(invalidPayload.details.inputSchemaRef, "/schema#/queries/properties/workflowDirectory");
    assert.equal(invalidPayload.details.transport, "query");
    const invalidIssues = invalidPayload.details.issues.map(issue => `${issue.path}:${issue.keyword}`);
    for (const expected of ["/limit:pattern", "/role:enum", "/bogus:additionalProperties"]) {
      assert.ok(invalidIssues.includes(expected), `missing ${expected} in ${invalidIssues.join(", ")}`);
    }
    assert.equal(fixture.count("/workflow-directory"), 0, "invalid dry-run never sends the operation");

    const sourceInput = fixture.writeInput("source.json", { id: "obj-1", category: "input" });
    const source = await fixture.run(["api", "call", "collaboration_source", "--input", sourceInput, "--dry-run", "--json"]);
    assert.equal(source.status, 0, source.stderr);
    const sourcePayload = JSON.parse(source.stdout);
    assert.equal(sourcePayload.path, "/objects/obj-1/source");
    assert.deepEqual(sourcePayload.query, { category: "input" });
    assert.equal(sourcePayload.schemaValidated, true);
    assert.equal(sourcePayload.schemaValidation.transport, "query");

    const badSourceInput = fixture.writeInput("source-bad.json", { id: "obj-1", category: "secret", extra: 1 });
    const badSource = await fixture.run(["api", "call", "collaboration_source", "--input", badSourceInput, "--dry-run", "--json"]);
    assert.equal(badSource.status, 1);
    const badSourceIssues = JSON.parse(badSource.stderr).error.details.issues;
    assert.ok(badSourceIssues.some(issue => issue.path === "/category" && issue.keyword === "enum"));
    assert.ok(badSourceIssues.some(issue => issue.path === "/extra" && issue.keyword === "additionalProperties"));
    assert.equal(badSourceIssues.some(issue => issue.path === "/id"), false, "path params are not part of the query schema");
    assert.equal(fixture.count("/id") + fixture.count("/source"), 0);
  } finally { await fixture.close(); }
});

test("api call --dry-run marks operations without inputSchemaRef as not validated and keeps the old echo", async () => {
  const fixture = await createCliFixture();
  try {
    const result = await fixture.run(["api", "call", "collaboration_capabilities", "--dry-run", "--json"]);
    assert.equal(result.status, 0, result.stderr);
    const payload = JSON.parse(result.stdout);
    assert.equal(payload.dryRun, true);
    assert.equal(payload.operationId, "collaboration_capabilities");
    assert.equal(payload.method, "GET");
    assert.equal(payload.path, "/capabilities");
    assert.deepEqual(payload.query, {});
    assert.equal(payload.schemaValidated, false);
    assert.equal(payload.schemaValidation.status, "NOT_AVAILABLE");
    assert.equal(payload.schemaValidation.reason, "NO_INPUT_SCHEMA_REF");
    assert.equal(payload.schemaValidation.inputSchemaRef, null);
    assert.match(payload.schemaValidation.message, /未做本地 JSON Schema 校验/u);
    assert.equal(payload.note, "dry-run：未发送请求。");
    assert.equal(fixture.count("/schema"), 0);
    assert.equal(fixture.count("/capabilities"), 0);
  } finally { await fixture.close(); }
});

test("api call --dry-run validates the outgoing command body after auto-filling operation identity", async () => {
  const fixture = await createCliFixture();
  try {
    const validInput = fixture.writeInput("command-valid.json", {
      schemaVersion: "collaboration-command-v1", kind: "create", target: "task-1", input: { name: "新任务" },
    });
    const valid = await fixture.run(["api", "call", "collaboration_command", "--input", validInput, "--dry-run", "--json"]);
    assert.equal(valid.status, 0, valid.stderr);
    const payload = JSON.parse(valid.stdout);
    assert.equal(payload.schemaValidated, true);
    assert.equal(payload.schemaValidation.transport, "body");
    assert.equal(payload.schemaValidation.inputSchemaRef, "/schema#/command");
    assert.match(payload.body.operationId, /^xinzhi-/u);
    assert.equal(payload.body.idempotencyKey, payload.body.operationId);
    assert.equal(payload.body.kind, "create");
    assert.deepEqual(payload.body.input, { name: "新任务" });
    assert.equal(fixture.count("/commands"), 0, "dry-run never posts the command");

    const invalidInput = fixture.writeInput("command-invalid.json", {
      schemaVersion: "collaboration-command-v1", kind: "create", target: "task-1", input: {},
    });
    const invalid = await fixture.run(["api", "call", "collaboration_command", "--input", invalidInput, "--dry-run", "--json"]);
    assert.equal(invalid.status, 1);
    const error = JSON.parse(invalid.stderr).error;
    assert.equal(error.code, "DRY_RUN_SCHEMA_INVALID");
    assert.equal(error.details.transport, "body");
    assert.equal(error.details.inputSchemaRef, "/schema#/command");
    assert.ok(error.details.issues.some(issue => issue.path === "/input/name" && issue.keyword === "required"));
    assert.equal(error.details.issues.some(issue => issue.path === "/operationId"), false,
      "the generated operation identity is validated after auto-fill, not rejected before it");
    assert.equal(fixture.count("/commands"), 0);
  } finally { await fixture.close(); }
});

test("api call --input stays JSON-only: YAML-shaped input fails before schema validation or the operation request", async () => {
  const fixture = await createCliFixture();
  try {
    const yamlPath = join(fixture.home, "input.yaml");
    writeFileSync(yamlPath, "limit: 50\nrole: TASK\n");
    const result = await fixture.run([
      "api", "call", "collaboration_workflow_directory", "--input", yamlPath, "--dry-run", "--json",
    ]);
    assert.equal(result.status, 1);
    const error = JSON.parse(result.stderr).error;
    assert.equal(error.code, "INPUT_INVALID_JSON");
    assert.match(error.message, /当前不支持 YAML/u);
    assert.equal(fixture.count("/schema"), 0);
    assert.equal(fixture.count("/workflow-directory"), 0);
  } finally { await fixture.close(); }
});

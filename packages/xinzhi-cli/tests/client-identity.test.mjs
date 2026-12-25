import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { XiezuoClient } from "../src/client.ts";
import {
  AGENT_CLIENT_ENV, CLIENT_INSTANCE_ID_ENV, CLIENT_NAME_ENV, DSH_ENV_MARKERS,
  configuredClientIdentity, loadConfig, saveConfig,
} from "../src/config.ts";

/** Give each case a deterministic environment: the host may itself be DSH. */
function cleanEnv(extra = {}) {
  const env = { ...process.env };
  for (const key of [AGENT_CLIENT_ENV, CLIENT_NAME_ENV, CLIENT_INSTANCE_ID_ENV, ...DSH_ENV_MARKERS]) delete env[key];
  return { ...env, ...extra };
}

test("client instance id is persisted per install x OS user, random and stable; env is process-only", () => {
  const previousHome = process.env.XINZHI_CLI_HOME;
  try {
    const firstHome = mkdtempSync(join(tmpdir(), "xinzhi-client-home-a-"));
    const secondHome = mkdtempSync(join(tmpdir(), "xinzhi-client-home-b-"));
    process.env.XINZHI_CLI_HOME = firstHome;
    const first = configuredClientIdentity(loadConfig(), cleanEnv(), "0.1.3");
    assert.match(first.clientInstanceId, /^[0-9a-f-]{36}$/u);
    assert.equal(first.clientName, undefined, "no clientName is invented when nothing is configured");
    assert.equal(first.clientNameSource, "none");
    assert.equal(first.clientVersion, "0.1.3");
    assert.equal(statSync(join(firstHome, "config.json")).mode & 0o777, 0o600);
    const firstConfig = JSON.parse(readFileSync(join(firstHome, "config.json"), "utf8"));
    assert.equal(firstConfig.clientInstanceId, first.clientInstanceId);
    assert.equal(firstConfig.clientName, undefined, "no default 心织 is persisted");
    assert.equal(firstConfig.agentBadgeId, undefined);
    assert.equal(configuredClientIdentity(loadConfig(), cleanEnv(), "0.1.3").clientInstanceId, first.clientInstanceId,
      "same config directory across processes keeps the same instance id");
    process.env.XINZHI_CLI_HOME = secondHome;
    const second = configuredClientIdentity(loadConfig(), cleanEnv(), "0.1.3");
    assert.notEqual(second.clientInstanceId, first.clientInstanceId, "a different OS user/config root gets its own id");
    const overridden = configuredClientIdentity(loadConfig(), cleanEnv({
      [AGENT_CLIENT_ENV]: "WorkBuddy", [CLIENT_INSTANCE_ID_ENV]: "env-override-a7",
    }), "0.1.3");
    assert.equal(overridden.clientName, "WorkBuddy");
    assert.equal(overridden.clientNameSource, "env");
    assert.equal(overridden.clientInstanceId, "env-override-a7");
    assert.equal(JSON.parse(readFileSync(join(secondHome, "config.json"), "utf8")).clientInstanceId, second.clientInstanceId,
      "environment override is never written to config");
    process.env.XINZHI_CLI_HOME = firstHome;
    saveConfig({ ...loadConfig(), clientName: "DSH" });
    assert.equal(configuredClientIdentity(loadConfig(), cleanEnv(), "0.1.3").clientInstanceId, first.clientInstanceId,
      "changing clientName does not change the instance id");
  } finally {
    if (previousHome === undefined) delete process.env.XINZHI_CLI_HOME; else process.env.XINZHI_CLI_HOME = previousHome;
  }
});

test("Agent client name precedence: flag, XINZHI_AGENT_CLIENT, legacy env, local config, DSH environment, none", () => {
  const previousHome = process.env.XINZHI_CLI_HOME;
  try {
    process.env.XINZHI_CLI_HOME = mkdtempSync(join(tmpdir(), "xinzhi-client-name-"));
    const config = () => loadConfig();
    assert.equal(configuredClientIdentity(config(), cleanEnv(), "0.1.3").clientNameSource, "none");

    const dsh = configuredClientIdentity(config(), cleanEnv({ DSH_SESSION_ID: "dsh-session-1" }), "0.1.3");
    assert.equal(dsh.clientName, "DSH");
    assert.equal(dsh.clientNameSource, "dsh-environment");
    assert.equal(configuredClientIdentity(config(), cleanEnv({ DSH_HOME: "/tmp/dsh-home" }), "0.1.3").clientName, "DSH",
      "either DSH session or home marker identifies a DSH-launched CLI");
    assert.equal(configuredClientIdentity(config(), cleanEnv({ DSH_SESSION_ID: "   " }), "0.1.3").clientName, undefined,
      "blank DSH markers do not detect anything");

    saveConfig({ ...loadConfig(), clientName: "Codex" });
    const fromConfig = configuredClientIdentity(config(), cleanEnv({ DSH_SESSION_ID: "dsh-session-1" }), "0.1.3");
    assert.equal(fromConfig.clientName, "Codex");
    assert.equal(fromConfig.clientNameSource, "config", "an explicit local default outranks DSH auto-detection");

    const legacy = configuredClientIdentity(config(), cleanEnv({ [CLIENT_NAME_ENV]: "心织" }), "0.1.3");
    assert.equal(legacy.clientName, "心织");
    assert.equal(legacy.clientNameSource, "legacy-env");
    assert.equal(legacy.clientNameSource, "legacy-env", "XINZHI_CLIENT_NAME remains supported for compatibility");

    const envName = configuredClientIdentity(config(), cleanEnv({
      [AGENT_CLIENT_ENV]: "WorkBuddy", [CLIENT_NAME_ENV]: "心织",
    }), "0.1.3");
    assert.equal(envName.clientName, "WorkBuddy");
    assert.equal(envName.clientNameSource, "env", "XINZHI_AGENT_CLIENT wins over the legacy env name");

    const flag = configuredClientIdentity(config(), cleanEnv({
      [AGENT_CLIENT_ENV]: "WorkBuddy", [CLIENT_NAME_ENV]: "心织",
    }), "0.1.3", { agentClient: "Claude Code" });
    assert.equal(flag.clientName, "Claude Code");
    assert.equal(flag.clientNameSource, "option", "--agent-client wins for this process only");
    assert.equal(JSON.parse(readFileSync(join(process.env.XINZHI_CLI_HOME, "config.json"), "utf8")).clientName, "Codex",
      "the per-command flag is not persisted");
  } finally {
    if (previousHome === undefined) delete process.env.XINZHI_CLI_HOME; else process.env.XINZHI_CLI_HOME = previousHome;
  }
});

test("every SDK request carries the three client identity headers and never the retired agent headers", async () => {
  const seen = [];
  const fetchImpl = async (_url, init) => {
    seen.push(new Headers(init.headers));
    return new Response(JSON.stringify({ items: [] }), { status: 200, headers: { "content-type": "application/json" } });
  };
  const client = new XiezuoClient({ apiBase: "http://collab.test/api/collaboration/v1", organizationId: "org",
    accessToken: "token", fetch: fetchImpl, clientName: "心织", clientVersion: "9.9.9", clientInstanceId: "instance-a7" });
  await client.rawRequest("/organizations", { auth: true, withOrg: true });
  assert.equal(seen.length, 1);
  assert.equal(seen[0].get("x-wxt-client-name"), encodeURIComponent("心织"),
    "non-ASCII names travel as UTF-8 percent-encoded ByteString header values");
  assert.equal(seen[0].get("x-wxt-client-version"), "9.9.9");
  assert.equal(seen[0].get("x-wxt-client-instance-id"), "instance-a7");
  assert.equal(seen[0].get("x-wxt-agent-badge-id"), null);
  assert.equal(seen[0].get("x-wxt-agent-display-name"), null);
  assert.equal(seen[0].get("x-wxt-invocation-channel"), "sdk");
});

test("an unset clientName sends no header (server shows Agent); an ASCII name stays unchanged", async () => {
  let seen;
  const client = new XiezuoClient({ apiBase: "http://collab.test/api/collaboration/v1", organizationId: "org",
    accessToken: "token", fetch: async (_url, init) => { seen = new Headers(init.headers); return new Response("{}"); } });
  await client.rawRequest("/organizations");
  assert.equal(seen.get("x-wxt-client-name"), null, "the CLI no longer defaults to 心织");
  assert.equal(seen.get("x-wxt-client-version"), null);
  const ascii = new XiezuoClient({ apiBase: "http://collab.test/api/collaboration/v1", organizationId: "org",
    accessToken: "token", clientName: "DSH", fetch: async (_url, init) => { seen = new Headers(init.headers); return new Response("{}"); } });
  await ascii.rawRequest("/organizations");
  assert.equal(seen.get("x-wxt-client-name"), "DSH");
});

test("CLI resolves the Agent client from flag/env/legacy env/config/DSH and hints when missing", async () => {
  const { createHash } = await import("node:crypto");
  const { spawn } = await import("node:child_process");
  const { writeFileSync } = await import("node:fs");
  const { fileURLToPath } = await import("node:url");
  const { createServer } = await import("node:http");
  const schemaText = JSON.stringify({ schemaVersion: "agent-client-cli-test", definitions: {} });
  const digest = createHash("sha256").update(schemaText, "utf8").digest("hex");
  const guide = { version: "2026-12-25.1", summary: "摘要", content: "guide",
    fieldHints: { task: {}, step: {} }, lifecycleHints: { start: "开始", update: "进展", complete: "完成" } };
  const capabilities = { schemaVersion: "agent-client-cli-test", commandSchemaVersion: "v1", schemaUrl: "/schema",
    schemaDigest: digest, writebackGuide: guide, actions: [], limits: {} };
  const seen = [];
  const server = createServer((request, response) => {
    seen.push(request.headers["x-wxt-client-name"] ?? null);
    response.setHeader("content-type", "application/json");
    if (request.url === "/api/collaboration/v1/capabilities") response.end(JSON.stringify(capabilities));
    else if (request.url === "/api/collaboration/v1/schema") response.end(schemaText);
    else { response.statusCode = 404; response.end(JSON.stringify({ error: { code: "NOT_FOUND" } })); }
  });
  await new Promise((resolve, reject) => { server.once("error", reject); server.listen(0, "127.0.0.1", resolve); });
  const apiBase = `http://127.0.0.1:${server.address().port}/api/collaboration/v1`;
  const home = mkdtempSync(join(tmpdir(), "xinzhi-agent-client-cli-"));
  writeFileSync(join(home, "config.json"), JSON.stringify({ apiBase, organizationId: "org", clientId: "xinzhi-cli",
    schemaDigests: { [apiBase]: digest } }));
  writeFileSync(join(home, "credentials.json"), JSON.stringify({ version: 1, credentials: { [apiBase]: {
    apiBase, accessToken: "token", clientId: "xinzhi-cli", resource: `http://127.0.0.1:${server.address().port}/api/collaboration`,
    refreshToken: "unused", expiresAt: Date.now() + 3600_000, tokenEndpoint: `http://127.0.0.1:${server.address().port}/token` } } }));
  const cli = fileURLToPath(new URL("../src/cli.ts", import.meta.url));
  const cwd = fileURLToPath(new URL("../../..", import.meta.url));
  const run = (args, extraEnv = {}) => new Promise(resolve => {
    const env = { ...process.env, XINZHI_CLI_HOME: home,
      TSX_TSCONFIG_PATH: fileURLToPath(new URL("../tsconfig.json", import.meta.url)), XINZHI_API_BASE: "", XINZHI_ORG_ID: "" };
    for (const key of [AGENT_CLIENT_ENV, CLIENT_NAME_ENV, CLIENT_INSTANCE_ID_ENV, ...DSH_ENV_MARKERS]) delete env[key];
    const child = spawn(process.execPath, ["--import", "tsx", cli, ...args], { cwd, env: { ...env, ...extraEnv },
      stdio: ["ignore", "pipe", "pipe"] });
    let stdout = "", stderr = "";
    child.stdout.on("data", chunk => { stdout += chunk; });
    child.stderr.on("data", chunk => { stderr += chunk; });
    child.on("close", code => resolve({ code, stdout, stderr }));
  });
  try {
    const before = seen.length;
    const missing = await run(["xiezuo", "guide", "--json"]);
    assert.equal(missing.code, 0, missing.stderr);
    assert.equal(JSON.parse(missing.stdout).content, "guide");
    assert.match(missing.stderr, /--agent-client/u, "missing name must hint how to set it on stderr");
    assert.match(missing.stderr, /XINZHI_AGENT_CLIENT/u);
    assert.match(missing.stderr, /未设置 Agent 客户端/u);
    assert.deepEqual(seen.slice(before).map(value => value === null), [true, true],
      "with no name the CLI sends no x-wxt-client-name header");

    const flag = await run(["xiezuo", "guide", "--json", "--agent-client", "Claude Code"]);
    assert.equal(flag.code, 0, flag.stderr);
    const flagSeen = seen.slice(before + 2);
    assert.deepEqual(flagSeen.map(value => value === null), [false, false]);
    assert.equal(decodeURIComponent(flagSeen[0]), "Claude Code");

    const envRun = await run(["xiezuo", "guide", "--json"], { [AGENT_CLIENT_ENV]: "WorkBuddy" });
    assert.equal(envRun.code, 0, envRun.stderr);
    assert.equal(seen[before + 4], encodeURIComponent("WorkBuddy"));
    assert.doesNotMatch(envRun.stderr, /尚未设置 Agent 客户端/u);

    const dshRun = await run(["xiezuo", "guide", "--json"], { DSH_SESSION_ID: "dsh-cli-session" });
    assert.equal(dshRun.code, 0, dshRun.stderr);
    assert.equal(seen[before + 6], "DSH", "a DSH-launched CLI auto-detects DSH");

    const legacy = await run(["xiezuo", "guide", "--json"], { [CLIENT_NAME_ENV]: "心织" });
    assert.equal(legacy.code, 0, legacy.stderr);
    assert.equal(seen[before + 8], encodeURIComponent("心织"), "XINZHI_CLIENT_NAME stays compatible");

    writeFileSync(join(home, "config.json"), JSON.stringify({ apiBase, organizationId: "org", clientId: "xinzhi-cli",
      schemaDigests: { [apiBase]: digest }, clientName: "Codex" }));
    const configured = await run(["xiezuo", "guide", "--json"]);
    assert.equal(configured.code, 0, configured.stderr);
    assert.equal(seen[before + 10], "Codex", "the local clientName config is the default source");
  } finally {
    await new Promise(resolve => server.close(resolve));
  }
});

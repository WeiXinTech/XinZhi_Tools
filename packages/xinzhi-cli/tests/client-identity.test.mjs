import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { XiezuoClient } from "../src/client.ts";
import { CLIENT_INSTANCE_ID_ENV, CLIENT_NAME_ENV, configuredClientIdentity, loadConfig, saveConfig } from "../src/config.ts";

test("client instance id is persisted per install x OS user, random and stable; env is process-only", () => {
  const previousHome = process.env.XINZHI_CLI_HOME;
  const previousInstance = process.env[CLIENT_INSTANCE_ID_ENV];
  const previousName = process.env[CLIENT_NAME_ENV];
  try {
    delete process.env[CLIENT_INSTANCE_ID_ENV];
    delete process.env[CLIENT_NAME_ENV];
    const firstHome = mkdtempSync(join(tmpdir(), "xinzhi-client-home-a-"));
    const secondHome = mkdtempSync(join(tmpdir(), "xinzhi-client-home-b-"));
    process.env.XINZHI_CLI_HOME = firstHome;
    const first = configuredClientIdentity(loadConfig(), process.env, "0.1.3");
    assert.match(first.clientInstanceId, /^[0-9a-f-]{36}$/u);
    assert.equal(first.clientName, "心织");
    assert.equal(first.clientVersion, "0.1.3");
    assert.equal(statSync(join(firstHome, "config.json")).mode & 0o777, 0o600);
    const firstConfig = JSON.parse(readFileSync(join(firstHome, "config.json"), "utf8"));
    assert.equal(firstConfig.clientInstanceId, first.clientInstanceId);
    assert.equal(firstConfig.agentBadgeId, undefined);
    assert.equal(configuredClientIdentity(loadConfig(), process.env, "0.1.3").clientInstanceId, first.clientInstanceId,
      "same config directory across processes keeps the same instance id");
    process.env.XINZHI_CLI_HOME = secondHome;
    const second = configuredClientIdentity(loadConfig(), process.env, "0.1.3");
    assert.notEqual(second.clientInstanceId, first.clientInstanceId, "a different OS user/config root gets its own id");
    process.env[CLIENT_NAME_ENV] = "DSH";
    process.env[CLIENT_INSTANCE_ID_ENV] = "env-override-a7";
    const overridden = configuredClientIdentity(loadConfig(), process.env, "0.1.3");
    assert.equal(overridden.clientName, "DSH");
    assert.equal(overridden.clientInstanceId, "env-override-a7");
    assert.equal(JSON.parse(readFileSync(join(secondHome, "config.json"), "utf8")).clientInstanceId, second.clientInstanceId,
      "environment override is never written to config");
    delete process.env[CLIENT_NAME_ENV];
    delete process.env[CLIENT_INSTANCE_ID_ENV];
    process.env.XINZHI_CLI_HOME = firstHome;
    saveConfig({ ...loadConfig(), clientName: "DSH" });
    assert.equal(configuredClientIdentity(loadConfig(), process.env, "0.1.3").clientInstanceId, first.clientInstanceId,
      "changing clientName does not change the instance id");
  } finally {
    if (previousHome === undefined) delete process.env.XINZHI_CLI_HOME; else process.env.XINZHI_CLI_HOME = previousHome;
    if (previousInstance === undefined) delete process.env[CLIENT_INSTANCE_ID_ENV]; else process.env[CLIENT_INSTANCE_ID_ENV] = previousInstance;
    if (previousName === undefined) delete process.env[CLIENT_NAME_ENV]; else process.env[CLIENT_NAME_ENV] = previousName;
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

test("an ASCII clientName is unchanged by header encoding", async () => {
  let seen;
  const client = new XiezuoClient({ apiBase: "http://collab.test/api/collaboration/v1", organizationId: "org",
    accessToken: "token", clientName: "DSH", fetch: async (_url, init) => { seen = new Headers(init.headers); return new Response("{}"); } });
  await client.rawRequest("/organizations");
  assert.equal(seen.get("x-wxt-client-name"), "DSH");
});

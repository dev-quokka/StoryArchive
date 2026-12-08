const assert = require("node:assert/strict");
const { mkdtempSync, rmSync } = require("node:fs");
const { tmpdir } = require("node:os");
const { join } = require("node:path");
const { Readable } = require("node:stream");
const { test } = require("node:test");
const { randomBytes } = require("node:crypto");
const { deploymentConfig, createDeployment, hashCode } = require("./deployment");
const { analysisRoute } = require("./route");

function fixture(t, overrides = {}) {
  const directory = mkdtempSync(join(tmpdir(), "storyarchive-"));
  const first = randomBytes(24).toString("base64url");
  const second = randomBytes(24).toString("base64url");
  const expired = randomBytes(24).toString("base64url");
  const config = { path: join(directory, "usage.sqlite"), settings: { mode: "openai", model: "fixture" },
    perCode: 10, total: 50, concurrent: 1,
    codes: new Map([[hashCode(first), 100], [hashCode(second), 100], [hashCode(expired), 0]]),
    ...overrides };
  const opened = [];
  t.after(() => {
    for (const deployment of opened) deployment.close();
    rmSync(directory, { recursive: true, force: true });
  });
  function open(usage) {
    const deployment = createDeployment(config, usage, () => 1);
    opened.push(deployment);
    return deployment;
  }
  let calls = 0;
  async function post(deployment, code, { hold, payload } = {}) {
    const body = payload ?? { mode: "openai", input: {
      knownCharacters: [], knownLocations: [],
      messages: [{ role: "user", speaker: "직접 입력", text: "가상 스토리" }]
    } };
    const req = Object.assign(Readable.from([Buffer.from(JSON.stringify(body))]), {
      method: "POST", headers: { "content-type": "application/json", authorization: "Bearer " + code }
    });
    const res = { writeHead(status) { this.status = status; return this; }, end() {} };
    await analysisRoute(req, res, {
      deployment, async analyzeInput() { calls++; await hold; return { result: {} }; }
    });
    return res.status;
  }
  return { config, first, second, expired, open, post, calls: () => calls,
    close(deployment) { deployment.close(); opened.splice(opened.indexOf(deployment), 1); } };
}

test("invalid, expired, revoked and malformed requests never reach the model", async (t) => {
  const f = fixture(t);
  const service = f.open();
  assert.equal(await f.post(service, "wrong"), 401);
  assert.equal(await f.post(service, f.expired), 401);
  f.config.codes.delete(hashCode(f.first));
  assert.equal(await f.post(service, f.first), 401);
  assert.equal(await f.post(service, f.second, { payload: { caseId: "fixture", mode: "openai" } }), 400);
  assert.equal(f.calls(), 0);
});

test("per-code and total limits survive reopening the SQLite file", async (t) => {
  const f = fixture(t, { perCode: 1, total: 2 });
  let service = f.open();
  assert.equal(await f.post(service, f.first), 200);
  f.close(service);
  service = f.open();
  assert.equal(await f.post(service, f.first), 429);
  assert.equal(await f.post(service, f.second), 200);
  f.close(service);
  service = f.open();
  const newlyIssued = randomBytes(24).toString("base64url");
  f.config.codes.set(hashCode(newlyIssued), 100);
  assert.equal(await f.post(service, newlyIssued), 429);
  assert.equal(f.calls(), 2);
});

test("concurrent and storage-error requests do not reach the model", async (t) => {
  const f = fixture(t);
  const service = f.open();
  const hold = Promise.withResolvers();
  const first = f.post(service, f.first, { hold: hold.promise });
  try {
    await new Promise(setImmediate);
    assert.equal(f.calls(), 1);
    assert.equal(await f.post(service, f.second), 429);
    assert.equal(f.calls(), 1);
  } finally {
    hold.resolve();
    await first;
  }
  assert.equal(await f.post(service, f.second), 200);
  const broken = f.open({ reserve() { throw new Error("fixture disk failure"); }, close() {} });
  assert.equal(await f.post(broken, f.second), 503);
  assert.equal(f.calls(), 2);
});

test("deployment requires explicit AI configuration and uses the specified defaults", (t) => {
  const f = fixture(t);
  const env = { STORY_AI_MODE: "mock", STORY_USAGE_DB: f.config.path,
    STORY_ACCESS_CODES: JSON.stringify({ [hashCode(f.first)]: "2030-01-01T00:00:00Z" }) };
  const defaults = deploymentConfig(env);
  assert.deepEqual([defaults.perCode, defaults.total, defaults.concurrent], [10, 50, 1]);
  assert.throws(() => deploymentConfig({ ...env, STORY_AI_MODE: "openai" }), /OPENAI_API_KEY/);
  assert.throws(() => deploymentConfig({ ...env, STORY_TOTAL_LIMIT: "0" }), /STORY_TOTAL_LIMIT/);
});

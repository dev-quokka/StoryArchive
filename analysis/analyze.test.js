const assert = require("node:assert/strict");
const { test } = require("node:test");
const { fixtures } = require("./fixtures");
const { analyze, config, validateResult } = require("./analyze");

const settings = { mode: "openai", key: "test-placeholder", model: "test-model" };
const fixture = fixtures.get("both");
const success = (text, type = "output_text") => ({
  ok: true,
  json: async () => ({
    status: "completed",
    output: [{ type: "message", content: [{ type, text }] }],
    usage: { input_tokens: 42, output_tokens: 10 }
  })
});

for (const [id, example] of fixtures) {
  test(`mock · ${id}`, async () => {
    const output = await analyze(example, config({}), () => assert.fail("unexpected network request"));
    assert.deepEqual(output, { result: example.expected, usage: null });
  });
}

test("live mode requires explicit activation and a key", () => {
  assert.equal(config({ OPENAI_API_KEY: "placeholder" }).mode, "mock");
  assert.equal(config({ STORY_AI_MODE: "openai" }).mode, "mock");
  assert.equal(config({ STORY_AI_MODE: "openai", OPENAI_API_KEY: "placeholder" }).mode, "openai");
});

test("Structured Outputs request and usage mapping with stubbed transport", async () => {
  const output = await analyze(fixture, settings, async (url, options) => {
    const body = JSON.parse(options.body);
    assert.equal(url, "https://api.openai.com/v1/responses");
    assert.equal(body.model, settings.model);
    assert.equal(body.store, false);
    assert.equal(body.text.format.strict, true);
    assert.deepEqual(JSON.parse(body.input), fixture.input);
    return success(JSON.stringify(fixture.expected));
  });
  assert.deepEqual(output, { result: fixture.expected, usage: { inputTokens: 42, outputTokens: 10 } });
});

test("invalid JSON, schema, refusal and timeout", async () => {
  await assert.rejects(analyze(fixture, settings, async () => success("!")), SyntaxError);
  await assert.rejects(analyze(fixture, settings, async () => success('{"newCharacters":[]}')), /Schema/);
  await assert.rejects(analyze(fixture, settings, async () => success("", "refusal")), /거절/);
  await assert.rejects(analyze(fixture, settings, async (url, { signal }) => {
    await require("node:timers/promises").setTimeout(20);
    signal.throwIfAborted();
  }, 1), { name: "TimeoutError" });
});

test("existing descriptions and duplicate additions are excluded", () => {
  const value = {
    newCharacters: [{ name: " 서윤 ", description: "다른 설명" },
      ...fixture.expected.newCharacters, ...fixture.expected.newCharacters],
    newLocations: [{ name: "달빛 등대", description: "다른 특징" }, ...fixture.expected.newLocations],
    locationUpdates: [
      { characterName: "나래", locationName: "달빛 등대" },
      ...fixture.expected.locationUpdates,
      { characterName: "미루", locationName: "등록되지 않은 장소" }
    ]
  };
  assert.deepEqual(validateResult(value, fixture.input), fixture.expected);
});

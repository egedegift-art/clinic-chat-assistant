import assert from "node:assert/strict";
import { test } from "node:test";
import { loadSampleConfig, loadSamples, playSample } from "../samples/play.js";

for (const sample of loadSamples()) {
  test(`sample chat: ${sample.title}`, async () => {
    const { problems } = await playSample(sample, { config: loadSampleConfig() });
    assert.deepEqual(problems, []);
  });
}

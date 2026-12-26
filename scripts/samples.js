// npm run samples: plays the sample chats and checks the answers.

import { createBrain } from "../src/brain.js";
import { readSettings } from "../src/settings.js";
import { loadSampleConfig, loadSamples, playSample } from "../samples/play.js";
import { needClaudeKey } from "./_shared.js";

const live = process.argv.includes("--live");
const config = loadSampleConfig();
let brain;
if (live) {
  readSettings();
  needClaudeKey();
  brain = createBrain({ config });
}
console.log(live ? "Real answers from Claude.\n" : "Scripted answers. Add -- --live to test real ones.\n");

const problems = [];
for (const sample of loadSamples()) {
  const result = await playSample(sample, { config, brain });
  problems.push(...result.problems);
  console.log(`── ${sample.title} ${result.problems.length === 0 ? "✓" : "✗"}\n${result.transcript.join("\n")}\n`);
}
console.log(problems.length === 0 ? "Every sample chat went as expected." : `To look at:\n${problems.map((problem) => `- ${problem}`).join("\n")}`);
process.exitCode = problems.length === 0 ? 0 : 1;

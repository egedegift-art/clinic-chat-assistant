import { ConfigError, loadConfig } from "../src/config.js";

export function loadConfigOrExit() {
  try {
    return loadConfig();
  } catch (error) {
    if (!(error instanceof ConfigError)) throw error;
    console.error(`clinic.yaml needs a few fixes:\n${error.problems.map((problem) => `- ${problem}`).join("\n")}`);
    process.exit(1);
  }
}

export function needClaudeKey() {
  if (process.env.ANTHROPIC_API_KEY?.trim()) return;
  console.error("This needs your Claude API key. Put it in .env after ANTHROPIC_API_KEY=");
  process.exit(1);
}

export const quietLog = { info() {}, warn() {}, error: (...parts) => console.error(...parts) };

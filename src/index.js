import { createAssistant } from "./assistant.js";
import { createBrain } from "./brain.js";
import { ConfigError, findWarnings, loadConfig } from "./config.js";
import { createServer } from "./server.js";
import { readSettings } from "./settings.js";
import { openStore } from "./store.js";
import { MINUTE } from "./time.js";
import { createWhatsApp } from "./whatsapp.js";

function start() {
  const settings = readSettings();
  if (settings.missing.length > 0) throw new ConfigError(settings.missing);
  const config = loadConfig();
  findWarnings(config).forEach((warning) => console.warn(`Note: ${warning}`));

  const store = openStore(settings.database);
  const assistant = createAssistant({ config, store, brain: createBrain({ config }), whatsapp: createWhatsApp(settings) });
  const server = createServer({ assistant, ...settings });

  let ticking = false;
  const timer = setInterval(async () => {
    if (ticking) return;
    ticking = true;
    try {
      await assistant.tick();
    } catch (error) {
      console.error("Follow-ups could not run.", error);
    } finally {
      ticking = false;
    }
  }, MINUTE);

  server.listen(settings.port, () => {
    console.log(`${config.assistant.name} is answering for ${config.clinic.name} on port ${settings.port}.`);
    assistant.resume();
  });

  const stop = () => {
    clearInterval(timer);
    // Unanswered messages stay in the database and are picked up next time.
    server.close(() => process.exit(0));
    setTimeout(() => process.exit(0), 5000).unref();
  };
  process.on("SIGTERM", stop);
  process.on("SIGINT", stop);
}

try {
  start();
} catch (error) {
  if (!(error instanceof ConfigError)) throw error;
  console.error(`The assistant can't start yet:\n${error.problems.map((problem) => `- ${problem}`).join("\n")}`);
  process.exit(1);
}

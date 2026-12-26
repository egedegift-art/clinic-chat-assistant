// npm run chat: talk to your assistant here. Nothing goes to WhatsApp.

import { createInterface } from "node:readline/promises";
import { createAssistant } from "../src/assistant.js";
import { createBrain } from "../src/brain.js";
import { readSettings } from "../src/settings.js";
import { openStore } from "../src/store.js";
import { loadConfigOrExit, needClaudeKey, quietLog } from "./_shared.js";

readSettings();
needClaudeKey();
const config = loadConfigOrExit();
config.handover.alertNumber ||= "10000000000";
config.handover.alertTemplate = "";

const whatsapp = {
  async sendText(contact, body) {
    console.log(contact.phone === config.handover.alertNumber ? `   [alert to staff] ${body}` : `\n${config.assistant.name}: ${body}`);
    return null;
  },
  showTyping: async () => {},
};
const client = { userId: "practice", phone: null, profileName: "" };
const store = openStore();
const assistant = createAssistant({ config, store, brain: createBrain({ config }), whatsapp, log: quietLog });

console.log(`You are now a client writing to ${config.clinic.name}. Type "exit" to leave, or "again" to start a new chat.\n`);
const terminal = createInterface({ input: process.stdin, output: process.stdout, prompt: "You: " });
terminal.prompt();
for await (const line of terminal) {
  const body = line.trim();
  if (body === "exit") break;
  if (body === "again") {
    store.forget(client.userId);
    console.log("\n(New chat)\n");
  } else if (body) {
    const quietBefore = store.findOrCreateContact(client).quietUntil > Date.now();
    assistant.receive([{ kind: "client-message", from: client, id: crypto.randomUUID(), type: "text", body, at: Date.now() }]);
    await assistant.settle();
    if (quietBefore) console.log('   [The assistant is quiet, because staff have this chat now. Type "again" to start over.]');
    console.log();
  }
  terminal.prompt();
}

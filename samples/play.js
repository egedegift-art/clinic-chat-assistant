// Plays the sample chats through the real program, with only WhatsApp faked.

import { readFileSync } from "node:fs";
import { parse } from "yaml";
import { createAssistant } from "../src/assistant.js";
import { loadConfig } from "../src/config.js";
import { openStore } from "../src/store.js";

const STAFF = "15550100999";
const SILENT_LOG = { info() {}, warn() {}, error() {} };
const here = (name) => new URL(name, import.meta.url);

export const loadSamples = () => parse(readFileSync(here("chats.yaml"), "utf8"));

export function loadSampleConfig() {
  const config = loadConfig(here("clinic.sample.yaml"));
  config.handover.alertNumber = STAFF;
  return config;
}

const blank = { reply: "", action: "reply", staff_note: "", client_name: "", service: "", booking_day: "", booking_time: "", follow_up: false };

/** Stands in for Claude, and hands out the scripted drafts in order. */
function scriptedBrain() {
  const drafts = [];
  return {
    load: (next = []) => drafts.push(...next.map((draft) => ({ ...blank, ...draft }))),
    left: () => drafts.length,
    async think() {
      if (drafts.length === 0) throw new Error("The program asked for an answer that isn't in the script.");
      return drafts.shift();
    },
  };
}

const has = (text, words) => text.toLowerCase().includes(words.toLowerCase());

/** Returns the transcript and a list of what went wrong, if anything. */
export async function playSample(sample, { config, brain }) {
  const script = brain ?? scriptedBrain();
  const store = openStore();
  const client = { userId: "US.sample", phone: "15550100123", profileName: "" };
  const at = Date.parse("2026-01-12T15:00:00Z"); // a Monday morning at the clinic
  const transcript = [];
  const problems = [];
  let sent = [];
  const whatsapp = {
    async sendText(to, body) {
      sent.push({ to: to.phone === STAFF ? "staff" : "client", body });
      return null;
    },
    showTyping: async () => {},
  };
  const assistant = createAssistant({ config, store, brain: script, whatsapp, log: SILENT_LOG, now: () => at });

  for (const [index, turn] of sample.turns.entries()) {
    sent = [];
    script.load?.(turn.drafts);
    const type = turn.client_sends ?? "text";
    transcript.push(`Client: ${turn.client ?? `(${type})`}`);
    assistant.receive([{ kind: "client-message", from: client, id: `message-${index}`, type, body: turn.client ?? "", at }]);
    await assistant.settle();

    const toClient = sent.filter(({ to }) => to === "client").map(({ body }) => body).join("\n");
    const toStaff = sent.filter(({ to }) => to === "staff").map(({ body }) => body).join("\n");
    transcript.push(toClient ? `Assistant: ${toClient}` : "Assistant: (stays quiet)");
    if (toStaff) transcript.push(`  Alert to staff: ${toStaff}`);

    const contact = store.findOrCreateContact(client);
    const action = !toClient ? "silent" : contact.quietUntil > at ? "handover" : contact.booked ? "booking" : "reply";
    const { expect } = turn;
    const fail = (text) => problems.push(`${sample.title}, message ${index + 1}: ${text}`);
    if (expect.action && expect.action !== action) fail(`expected "${expect.action}", got "${action}".`);
    if (expect.says_one_of && !expect.says_one_of.some((words) => has(toClient, words))) fail(`the reply has none of: ${expect.says_one_of.join(", ")}.`);
    for (const words of expect.never_says ?? []) if (has(toClient, words)) fail(`the reply says "${words}".`);
    for (const words of expect.alert_says ?? []) if (!has(toStaff, words)) fail(`the staff alert doesn't mention "${words}".`);
    if (script.left?.() > 0) fail("not every scripted draft was used.");
  }
  store.close();
  return { transcript, problems };
}

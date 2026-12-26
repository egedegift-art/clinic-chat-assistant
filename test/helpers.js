import { readFileSync } from "node:fs";
import { createAssistant } from "../src/assistant.js";
import { parseConfig } from "../src/config.js";
import { openStore } from "../src/store.js";
import { HOUR } from "../src/time.js";

export const STAFF = "15550100999";
export const CLIENT = { userId: "US.client", phone: "15550100123", profileName: "Dee" };
export const sampleText = readFileSync(new URL("../samples/clinic.sample.yaml", import.meta.url), "utf8");

/** The sample config, with text swapped in clinic.yaml itself. */
export function sampleConfig(...swaps) {
  let text = sampleText;
  for (const [from, to] of swaps) {
    if (!text.includes(from)) throw new Error(`The sample config has no "${from}"`);
    text = text.replace(from, to);
  }
  return parseConfig(text);
}

export const draft = (changes) => ({
  reply: "Hello, how may I help you?",
  action: "reply",
  staff_note: "",
  client_name: "",
  service: "",
  booking_day: "",
  booking_time: "",
  follow_up: false,
  ...changes,
});

/** An assistant with a fake WhatsApp, a scripted model and a clock we control. */
export function setUp({ config = sampleConfig([`alert_number: ""`, `alert_number: "${STAFF}"`]), think, store = openStore(), start = "2026-01-12T15:00:00Z" } = {}) {
  const world = { time: Date.parse(start), sent: [], templates: [], asked: [], failSends: false, config, store };
  let count = 0;
  const whatsapp = {
    async sendText(to, body) {
      if (world.failSends) throw new Error("no connection");
      world.sent.push({ to: to.phone === STAFF ? "staff" : "client", body });
      return `sent-${world.sent.length}`;
    },
    async sendTemplate(to, template) {
      world.templates.push({ to: to.phone, ...template });
      return `template-${world.templates.length}`;
    },
    showTyping: async () => {},
  };
  const brain = {
    async think(request) {
      world.asked.push(request);
      return draft(await think?.(request, world));
    },
  };
  const log = { info() {}, warn() {}, error() {} };
  world.assistant = createAssistant({ config, store, brain, whatsapp, log, now: () => world.time });
  world.event = (body, changes) => ({ kind: "client-message", from: CLIENT, id: `m${(count += 1)}`, type: "text", body, at: world.time, ...changes });
  world.say = async (body, changes) => {
    world.assistant.receive([world.event(body, changes)]);
    await world.assistant.settle();
  };
  world.staffSay = (body) => world.assistant.receive([{ kind: "staff-message", to: CLIENT, id: `m${(count += 1)}`, type: "text", body, at: world.time }]);
  world.staffAnswers = (body, answers, changes) => world.say(body, { from: { userId: "US.staff", phone: STAFF, profileName: "" }, answers, ...changes });
  world.pass = (hours) => (world.time += hours * HOUR);
  world.toClient = () => world.sent.filter(({ to }) => to === "client").map(({ body }) => body);
  world.toStaff = () => world.sent.filter(({ to }) => to === "staff").map(({ body }) => body);
  return world;
}

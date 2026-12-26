// Decides what happens to each message: answer, hand over, or stay quiet.

import { NoAnswerError } from "./brain.js";
import { checkReply, isEmergency, isOptOut } from "./guards.js";
import { buildSituation, cleanName } from "./prompt.js";
import { HOUR, isWithin, nearestAllowed } from "./time.js";

const DAY = 24 * HOUR;
const NEW_CONVERSATION_AFTER = 7 * DAY;
// WhatsApp can deliver a message hours late. An instant reply would look odd.
const TOO_LATE_TO_REPLY = 12 * HOUR;
// WhatsApp's own limit is 24 hours. Stop a little before it.
const REPLY_WINDOW = 23.5 * HOUR;
const REPLIES_PER_HOUR = 20;
const LONGEST_MESSAGE = 2000;

const PICTURES = new Set(["image", "video", "document"]);
const IGNORED = new Set(["reaction", "sticker", "system"]);

const describe = ({ type, body }) => {
  if (!body) return `(The client sent something you can't open: ${type}.)`;
  return body.length > LONGEST_MESSAGE ? `${body.slice(0, LONGEST_MESSAGE)} (The rest of this long message was cut.)` : body;
};

/** Our stored chat, in the shape Claude expects. */
function toModelMessages(history) {
  const messages = history.map(({ author, type, body }) => {
    if (author === "assistant") return { role: "assistant", content: body };
    if (author === "staff") return { role: "user", content: `(A team member replied to the client: ${body || type})` };
    return { role: "user", content: describe({ type, body }) };
  });
  const start = messages.findIndex(({ role }) => role === "user");
  return start === -1 ? [] : messages.slice(start);
}

export function createAssistant({ config, store, brain, whatsapp, log = console, now = Date.now, waitForMore = 4000 }) {
  const { handover, followups, safety, messages: standard } = config;
  const timers = new Map();
  const queues = new Map();
  const trouble = { whatsapp: "", claude: "" };
  let cleanedAt = 0;

  // ── Sending ────────────────────────────────────────────────

  async function send(contact, body) {
    try {
      const whatsappId = await whatsapp.sendText(contact, body);
      store.addMessage({ contactId: contact.id, whatsappId, author: "assistant", body, at: now() });
      trouble.whatsapp = "";
      return true;
    } catch (error) {
      trouble.whatsapp = error.message;
      log.error(`A reply could not be sent. WhatsApp says: ${error.message}`);
      return false;
    }
  }

  const nameOf = (contact) => contact.name || cleanName(contact.profileName) || "a new client";
  const reachOf = (contact) => (contact.phone ? `+${contact.phone}` : "number hidden by WhatsApp");
  const staff = { phone: handover.alertNumber };

  /** Writes to the alert phone, and remembers which client it was about. */
  async function tellStaff(contact, { text, reason }) {
    if (!handover.alertNumber) return;
    // Free text only arrives if the alert phone wrote to us in the last day.
    const canUseText = store.staffLastWrote() > now() - REPLY_WINDOW;
    try {
      const whatsappId =
        handover.alertTemplate && !canUseText
          ? await whatsapp.sendTemplate(staff, {
              name: handover.alertTemplate,
              language: handover.alertTemplateLanguage,
              values: [nameOf(contact), reachOf(contact), reason],
            })
          : await whatsapp.sendText(staff, text);
      if (whatsappId) store.addStaffMessage({ whatsappId, contactId: contact.id, fromStaff: false, at: now() });
    } catch (error) {
      log.error(`An alert about chat ${contact.id} could not be sent. WhatsApp says: ${error.message}`);
    }
  }

  async function alertStaff(contact, reason) {
    log.info(`Staff needed in chat ${contact.id}.`);
    const how = handover.replyFromAlertPhone ? "\n\nTo answer, swipe right on this message and type." : "";
    await tellStaff(contact, { reason, text: `Your chat with ${nameOf(contact)} (${reachOf(contact)}) needs a team member. ${reason}${how}` });
  }

  /** Shows staff what a client writes while the assistant is quiet. */
  async function passToStaff(contact, waiting) {
    if (!handover.replyFromAlertPhone) return;
    const words = waiting.filter(({ type }) => !IGNORED.has(type)).map(describe).join("\n");
    if (words) await tellStaff(contact, { text: `${nameOf(contact)}: ${words}`, reason: `New message: ${words}` });
  }

  /** Something the alert phone sent: usually an answer to pass on. */
  async function handleStaffMessage({ answers, body }) {
    if (!handover.replyFromAlertPhone) return;
    const answerStaff = (text) => whatsapp.sendText(staff, text).catch((error) => log.error(`The alert phone could not be answered. WhatsApp says: ${error.message}`));
    const contact = store.clientBehind(answers);
    if (!contact) {
      await answerStaff("Alerts will reach you here. To answer a client, swipe right on a message about them and type. To give a chat back to the assistant, do the same and type: done");
      return;
    }
    if (!body) {
      await answerStaff("I can only pass on text. Nothing was sent to the client.");
      return;
    }
    if (body.trim().toLowerCase() === "done") {
      store.updateContact(contact.id, { quietUntil: 0 });
      await answerStaff(`I'll answer ${nameOf(contact)} again from now on.`);
      return;
    }
    if (contact.lastIn < now() - DAY) {
      await answerStaff(`Not sent. WhatsApp only allows a reply within 24 hours, and ${nameOf(contact)} last wrote before that. You could call them instead: ${reachOf(contact)}.`);
      return;
    }
    store.updateContact(contact.id, { quietUntil: now() + handover.quietHours * HOUR, followUp: false });
    try {
      const whatsappId = await whatsapp.sendText(contact, body);
      store.addMessage({ contactId: contact.id, whatsappId, author: "staff", body, at: now() });
    } catch (error) {
      await answerStaff(`Your answer to ${nameOf(contact)} was not sent. WhatsApp says: ${error.message}`);
    }
  }

  async function handOver(contact, reply, reason) {
    // Go quiet first, so a second message can't start another reply.
    store.updateContact(contact.id, { quietUntil: now() + handover.quietHours * HOUR, followUp: false });
    const sent = await send(contact, reply);
    await alertStaff(contact, sent ? reason : `${reason} (My reply to the client could not be sent.)`);
  }

  // ── Answering ──────────────────────────────────────────────

  /** Asks for a reply, checks it, and gives the model one chance to fix it. */
  async function writeReply(contact) {
    const history = store.history(contact.id);
    const firstReply = !history.some(({ author, at }) => author === "assistant" && at > now() - NEW_CONVERSATION_AFTER);
    const situation = buildSituation(config, { now: now(), contact, firstReply });
    const messages = toModelMessages(history);
    const check = (answer) => checkReply(answer, config, { knownName: contact.name });

    const first = await brain.think({ situation, messages });
    const problems = check(first);
    if (problems.length === 0) return first;

    log.warn(`Rewriting a reply in chat ${contact.id}: ${problems.map(({ text }) => text).join(" ")}`);
    const second = await brain.think({
      situation: `${situation}\n\nYOUR LAST DRAFT WAS NOT SENT\nDraft: ${JSON.stringify(first.reply)}\nWhat to fix:\n${problems.map(({ text }) => `- ${text}`).join("\n")}\nWrite it again with this fixed.`,
      messages,
    });
    if (!check(second).some(({ serious }) => serious)) return second;
    if (!problems.some(({ serious }) => serious)) return first;
    throw new NoAnswerError("Two drafts broke the clinic's rules, so neither was sent.");
  }

  async function answer(contact, waiting) {
    const texts = waiting.filter(({ body }) => body);
    const allText = texts.map(({ body }) => body).join("\n");
    const isQuiet = contact.quietUntil > now();

    if (isEmergency(allText, safety.emergencyWords)) {
      if (contact.emergencyAt > now() - HOUR) return;
      store.updateContact(contact.id, { emergencyAt: now() });
      await handOver(contact, safety.emergencyMessage, "URGENT: the client may be describing an emergency. Please read the chat now.");
      return;
    }
    if (texts.some(({ body }) => isOptOut(body))) {
      store.updateContact(contact.id, { optedOut: true, followUp: false });
      if (!isQuiet) await send(contact, standard.opted_out);
      return;
    }
    if (isQuiet) {
      await passToStaff(contact, waiting);
      return;
    }

    const oldest = Math.min(...waiting.map(({ at }) => at));
    if (oldest < now() - TOO_LATE_TO_REPLY) {
      await alertStaff(contact, "This message reached me many hours late, so I did not answer it.");
      return;
    }
    if (waiting.some(({ type }) => PICTURES.has(type))) {
      if (handover.replyFromAlertPhone) await handOver(contact, standard.picture_not_seen, "The client sent a picture or a file, which I can't show you here.");
      else await handOver(contact, standard.picture, "The client sent a picture or a file.");
      return;
    }
    if (texts.length === 0) {
      const unreadable = waiting.filter(({ type }) => !IGNORED.has(type));
      if (unreadable.length > 0) await send(contact, unreadable.some(({ type }) => type === "audio") ? standard.voice_note : standard.unreadable);
      return;
    }
    if (store.repliesSince(contact.id, now() - HOUR) >= REPLIES_PER_HOUR) {
      await handOver(contact, standard.trouble, "This chat has been unusually busy, so I stopped replying.");
      return;
    }

    const lastId = waiting.at(-1).whatsappId;
    if (lastId) whatsapp.showTyping(lastId).catch(() => {});

    let reply;
    try {
      reply = await writeReply(contact);
      trouble.claude = "";
    } catch (error) {
      if (!(error instanceof NoAnswerError)) throw error;
      trouble.claude = error.message;
      log.error(`No reply could be written in chat ${contact.id}. ${error.message}`);
      if (store.contact(contact.id).quietUntil > now()) return;
      await handOver(contact, standard.trouble, "I could not write a reply to this client's last message.");
      return;
    }

    // A person may have answered while the reply was being written.
    if (store.contact(contact.id).quietUntil > now()) return;

    const service = config.services.find(({ name }) => name.toLowerCase() === reply.service.trim().toLowerCase())?.name;
    const known = {
      name: cleanName(reply.client_name) || contact.name,
      service: service ?? contact.service,
    };
    store.updateContact(contact.id, { ...known, followUp: reply.follow_up && reply.action === "reply" });
    const updated = store.contact(contact.id);

    if (reply.action === "handover") {
      await handOver(updated, reply.reply, reply.staff_note || "The client needs a team member.");
      return;
    }
    if (reply.action === "booking") {
      // The model may name the treatment when only the consultation is booked.
      const needsConsultation = config.services.some(({ name, needsConsultation: needed }) => needed && name === service);
      const booked = needsConsultation ? `Consultation for ${service}` : reply.service.trim();
      const booking = { name: known.name, service: booked, day: reply.booking_day.trim(), time: reply.booking_time.trim() };
      store.addBooking({ contactId: contact.id, ...booking, at: now() });
      store.updateContact(contact.id, { booked: true });
      await send(updated, reply.reply);
      await alertStaff(updated, `Booking request: ${booking.service}, ${booking.day}, ${booking.time}. Please confirm it with the client.`);
      return;
    }
    await send(updated, reply.reply);
  }

  async function handleChat(contactId) {
    const waiting = store.waitingMessages(contactId);
    if (waiting.length === 0) return;
    const contact = store.contact(contactId);
    try {
      await answer(contact, waiting);
    } catch (error) {
      log.error(`Something went wrong in chat ${contactId}.`, error);
      await handOver(contact, standard.trouble, "Something went wrong on my side in this chat.");
    } finally {
      store.markHandled(waiting.map(({ id }) => id));
    }
  }

  // ── One chat at a time, and wait for people who send several messages ──

  function inTurn(key, work) {
    const turn = (queues.get(key) ?? Promise.resolve())
      .then(work)
      .catch((error) => log.error(`Something could not be handled (${key}).`, error))
      .finally(() => {
        if (queues.get(key) === turn) queues.delete(key);
      });
    queues.set(key, turn);
  }

  function runNow(contactId) {
    clearTimeout(timers.get(contactId));
    timers.delete(contactId);
    inTurn(contactId, () => handleChat(contactId));
  }

  function runSoon(contactId) {
    clearTimeout(timers.get(contactId));
    timers.set(contactId, setTimeout(() => runNow(contactId), waitForMore));
  }

  // ── Follow-ups ─────────────────────────────────────────────

  const lastWordWasOurs = (contact) => store.history(contact.id, 1)[0]?.author === "assistant";

  const fill = (text, contact) =>
    text
      .replace(/ ?\{name\}/g, contact.name ? ` ${contact.name}` : "")
      .replaceAll("{service}", contact.service || "a treatment")
      .trim();

  async function sendFirstFollowUp(contact) {
    const { afterHours, message } = followups.first;
    if (contact.lastIn < now() - REPLY_WINDOW || contact.firstFollowUpAt > now() - NEW_CONVERSATION_AFTER) return;
    const due = nearestAllowed({
      target: contact.lastIn + afterHours * HOUR,
      earliest: contact.lastIn + Math.min(afterHours, 12) * HOUR,
      latest: contact.lastIn + REPLY_WINDOW,
      timezone: config.clinic.timezone,
      range: followups.between,
    });
    if (due === null || now() < due) return;
    // Noted before sending, so a failure can't turn into a message every minute.
    store.updateContact(contact.id, { firstFollowUpAt: now() });
    await send(contact, fill(message, contact));
  }

  async function sendSecondFollowUp(contact) {
    const { afterHours, template, templateLanguage } = followups.second;
    if (now() < contact.lastIn + afterHours * HOUR || contact.secondFollowUpAt > now() - 30 * DAY) return;
    store.updateContact(contact.id, { secondFollowUpAt: now(), followUp: false });
    const values = [contact.name || "there", contact.service || "a treatment"];
    try {
      const whatsappId = await whatsapp.sendTemplate(contact, { name: template, language: templateLanguage, values });
      store.addMessage({ contactId: contact.id, whatsappId, author: "assistant", body: `(Follow-up template sent about ${values[1]}.)`, at: now() });
    } catch (error) {
      log.error(`A second follow-up could not be sent. WhatsApp says: ${error.message}`);
    }
  }

  return {
    /** Saves what WhatsApp delivered, then answers in the background. */
    receive(events) {
      for (const event of events) {
        if (event.kind === "send-failed") {
          log.error(`WhatsApp could not deliver a message (${event.code ?? "no code"}): ${event.reason}`);
          continue;
        }
        const person = event.from ?? event.to;
        if (!person.userId && !person.phone) continue;
        if (event.from && person.phone && person.phone === handover.alertNumber) {
          const isNew = store.addStaffMessage({ whatsappId: event.id, fromStaff: true, at: now() });
          if (isNew && !IGNORED.has(event.type)) inTurn("staff", () => handleStaffMessage(event));
          continue;
        }

        const contact = store.findOrCreateContact(person);
        const at = Math.min(event.at || now(), now());
        const isNew = store.addMessage({
          contactId: contact.id,
          whatsappId: event.id,
          author: event.kind === "staff-message" ? "staff" : "client",
          type: event.type,
          body: event.body,
          at,
          waiting: event.kind === "client-message",
        });
        if (!isNew) continue;

        if (event.kind === "staff-message") {
          store.updateContact(contact.id, { quietUntil: Math.max(contact.quietUntil, at + handover.quietHours * HOUR), followUp: false });
          continue;
        }
        const startsOver = contact.lastIn < at - NEW_CONVERSATION_AFTER;
        store.updateContact(contact.id, {
          lastIn: Math.max(contact.lastIn, at),
          ...(person.profileName && { profileName: person.profileName }),
          ...(startsOver && { booked: false, service: "" }),
        });
        runSoon(contact.id);
      }
    },

    /** Picks up messages that were waiting when the program last stopped. */
    resume: () => store.contactsWaiting().forEach(runSoon),

    /** Runs every minute: follow-ups, and deleting old chats once a day. */
    async tick() {
      const oldest = now() - Math.max(REPLY_WINDOW, followups.second.enabled ? (followups.second.afterHours + 48) * HOUR : 0);
      if (isWithin(now(), config.clinic.timezone, followups.between)) {
        for (const contact of store.followUpCandidates(oldest)) {
          if (contact.quietUntil > now() || !lastWordWasOurs(contact)) continue;
          if (followups.first.enabled) await sendFirstFollowUp(contact);
          if (followups.second.enabled) await sendSecondFollowUp(store.contact(contact.id));
        }
      }
      if (now() - cleanedAt > DAY) {
        cleanedAt = now();
        store.deleteOlderThan(now() - config.keepDays * DAY);
      }
    },

    /** Answers everything that is waiting now, without the usual pause. */
    async settle() {
      while (timers.size > 0 || queues.size > 0) {
        [...timers.keys()].forEach(runNow);
        await Promise.all(queues.values());
      }
    },

    problems: () => Object.values(trouble).filter(Boolean),
  };
}

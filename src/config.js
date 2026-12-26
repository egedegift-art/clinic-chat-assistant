// Reads clinic.yaml and explains any mistake in plain words.

import { readFileSync } from "node:fs";
import { parseDocument } from "yaml";
import { DAYS, describeHours, parseRange } from "./time.js";

export class ConfigError extends Error {
  constructor(problems) {
    super(problems.join("\n"));
    this.name = "ConfigError";
    this.problems = problems;
  }
}

const DEFAULT_MESSAGES = {
  voice_note: "I'm sorry, I can't listen to voice notes or calls here. Could you please type your message?",
  unreadable: "I'm sorry, I can't open that here. Could you please type your message?",
  picture: "Thank you for sending this. A member of our team will look at it and reply to you here.",
  picture_not_seen: "Thank you. We can't open pictures or files in this chat. Could you please describe it in words? A member of our team will reply to you here.",
  trouble: "Thank you for your message. A member of our team will reply to you here as soon as possible.",
  opted_out: "Understood. We won't send you any follow-up messages. You can still write to us here at any time.",
};

const tidy = (value) => String(value ?? "").replace(/\s+/g, " ").trim();

export function loadConfig(path = "clinic.yaml") {
  let text;
  try {
    text = readFileSync(path, "utf8");
  } catch {
    throw new ConfigError([`I can't find ${path}. It should be in the main folder.`]);
  }
  return parseConfig(text);
}

export function parseConfig(text) {
  const document = parseDocument(text);
  if (document.errors.length > 0) {
    throw new ConfigError(
      document.errors.map((error) => {
        const line = error.linePos?.[0]?.line;
        return `Line ${line ?? "?"} can't be read. Check its spaces, colon and quote marks. If the text itself has a colon in it, put quote marks around the whole text.`;
      }),
    );
  }
  return buildConfig(document.toJS() ?? {});
}

function buildConfig(raw) {
  const problems = [];
  const need = (value, where) => {
    const clean = tidy(value);
    if (!clean) problems.push(`"${where}" is empty. Please fill it in.`);
    return clean;
  };
  const number = (value, where, { min, max, fallback }) => {
    const result = Number(value ?? fallback);
    if (!Number.isFinite(result) || result < min || result > max) {
      problems.push(`"${where}" should be a number from ${min} to ${max}. It says "${value}".`);
    }
    return result;
  };
  const range = (value, where) => {
    try {
      return parseRange(value);
    } catch {
      problems.push(`"${where}" should look like 09:00-18:00, or say closed. It says "${value ?? ""}".`);
      return null;
    }
  };
  const list = (value, where) => {
    if (value == null) return [];
    if (Array.isArray(value)) return value;
    problems.push(`"${where}" should be a list, with each item on its own line after a dash.`);
    return [];
  };
  // On unless told otherwise, or off unless told otherwise. Anything but a
  // plain true or false is a mistake worth pointing out.
  const flag = (value, where, fallback) => {
    if (value == null) return fallback;
    if (typeof value === "boolean") return value;
    problems.push(`"${where}" should be true or false. It says "${value}".`);
    return fallback;
  };

  const clinic = raw.clinic ?? {};
  const assistant = raw.assistant ?? {};
  const booking = raw.booking ?? {};
  const handover = raw.handover ?? {};
  const first = raw.followups?.first ?? {};
  const second = raw.followups?.second ?? {};
  const safety = raw.safety ?? {};
  const currency = need(clinic.currency, "clinic: currency");
  const price = (value) => (typeof value === "number" ? `${currency}${value.toLocaleString("en-US")}` : tidy(value));

  const timezone = need(clinic.timezone, "clinic: timezone");
  if (timezone) {
    try {
      new Intl.DateTimeFormat("en-US", { timeZone: timezone });
    } catch {
      problems.push(`"clinic: timezone" isn't one I know: "${timezone}". It should look like Europe/London.`);
    }
  }

  const hours = {};
  for (const day of DAYS) hours[day] = range(raw.hours?.[day], `hours: ${day}`);

  const services = list(raw.services, "services").map((service, index) => {
    const label = tidy(service?.name) || `number ${index + 1}`;
    return {
      name: need(service?.name, `services: name of ${label}`),
      price: need(price(service?.price ?? ""), `services: price of ${label}`),
      duration: tidy(service?.duration),
      about: tidy(service?.about),
      needsConsultation: flag(service?.needs_consultation, `services: needs_consultation of ${label}`, false),
    };
  });
  if (services.length === 0) problems.push(`"services" is empty. Add at least one treatment.`);
  const names = services.map((service) => service.name.toLowerCase());
  for (const name of new Set(names.filter((name, index) => name && names.indexOf(name) !== index))) {
    problems.push(`"services" lists "${name}" more than once.`);
  }

  const alertNumber = tidy(handover.alert_number).replace(/[\s()+-]/g, "");
  if (alertNumber && !/^[1-9]\d{7,14}$/.test(alertNumber)) {
    problems.push(`"handover: alert_number" should be a full number with its country code and no leading zero, in quote marks.`);
  }

  const replyFrom = tidy(handover.staff_reply_from).toLowerCase() || "alert phone";
  if (!["alert phone", "clinic phone"].includes(replyFrom)) {
    problems.push(`"handover: staff_reply_from" should be alert phone or clinic phone. It says "${replyFrom}".`);
  }

  const model = need(raw.ai?.model, "ai: model");
  const effort = tidy(raw.ai?.effort) || "low";
  if (!["low", "medium", "high"].includes(effort)) {
    problems.push(`"ai: effort" should be low, medium or high. It says "${effort}".`);
  }

  const config = {
    clinic: {
      name: need(clinic.name, "clinic: name"),
      about: tidy(clinic.about),
      address: need(clinic.address, "clinic: address"),
      directions: tidy(clinic.directions),
      mapLink: tidy(clinic.map_link),
      timezone,
      currency,
    },
    assistant: {
      name: need(assistant.name, "assistant: name"),
      tone: tidy(assistant.tone) || "Warm, polite and formal.",
      language: tidy(assistant.language) || "Reply in the language the client writes in.",
      maxWords: number(assistant.max_words, "assistant: max_words", { min: 15, max: 200, fallback: 50 }),
      introduce: flag(assistant.introduce_as_virtual_assistant, "assistant: introduce_as_virtual_assistant", true),
    },
    hours,
    services,
    booking: {
      consultationFee: booking.consultation_fee == null ? "" : price(booking.consultation_fee),
      howItWorks: tidy(booking.how_it_works),
      payment: tidy(booking.payment),
    },
    questions: list(raw.questions, "questions").map((item, index) => ({
      ask: need(item?.ask, `questions: ask, number ${index + 1}`),
      answer: need(item?.answer, `questions: answer, number ${index + 1}`),
    })),
    handover: {
      topics: list(handover.also_hand_over, "handover: also_hand_over").map(tidy).filter(Boolean),
      quietHours: number(handover.quiet_hours, "handover: quiet_hours", { min: 1, max: 720, fallback: 24 }),
      alertNumber,
      replyFromAlertPhone: replyFrom === "alert phone",
      alertTemplate: tidy(handover.alert_template),
      alertTemplateLanguage: tidy(handover.alert_template_language) || "en_US",
    },
    followups: {
      between: range(raw.followups?.send_between ?? "09:00-19:00", "followups: send_between") ?? { from: 540, to: 1140 },
      first: {
        enabled: flag(first.enabled, "followups: first: enabled", false),
        afterHours: number(first.after_hours, "followups: first: after_hours", { min: 1, max: 23, fallback: 20 }),
        message: tidy(first.message),
      },
      second: {
        enabled: flag(second.enabled, "followups: second: enabled", false),
        afterHours: number(second.after_hours, "followups: second: after_hours", { min: 24, max: 336, fallback: 44 }),
        template: tidy(second.template),
        templateLanguage: tidy(second.template_language) || "en_US",
      },
    },
    safety: {
      emergencyWords: list(safety.emergency_words, "safety: emergency_words").map(tidy).filter(Boolean),
      emergencyMessage: need(safety.emergency_message, "safety: emergency_message"),
      neverSay: list(safety.never_say, "safety: never_say").map(tidy).filter(Boolean),
    },
    messages: Object.fromEntries(
      Object.entries(DEFAULT_MESSAGES).map(([key, fallback]) => [key, tidy(raw.messages?.[key]) || fallback]),
    ),
    keepDays: number(raw.privacy?.keep_chats_for_days, "privacy: keep_chats_for_days", { min: 2, max: 3650, fallback: 90 }),
    ai: { model, effort },
  };

  if (config.followups.first.enabled && !config.followups.first.message) {
    problems.push(`"followups: first: message" is empty. Write it, or set enabled to false.`);
  }
  if (config.followups.second.enabled && !config.followups.second.template) {
    problems.push(`"followups: second: template" is empty. Add the template's name, or set enabled to false.`);
  }
  if (problems.length > 0) throw new ConfigError(problems);
  config.facts = describeClinic(config);
  return config;
}

/**
 * Everything the assistant is allowed to state as fact. The prompt shows this
 * text to the model, and guards.js checks replies against the same text.
 */
function describeClinic({ clinic, hours, services, booking, questions }) {
  const lines = [
    `Clinic: ${clinic.name}`,
    clinic.about && `About: ${clinic.about}`,
    `Address: ${clinic.address}`,
    clinic.directions && `Finding us: ${clinic.directions}`,
    clinic.mapLink && `Map: ${clinic.mapLink}`,
    "",
    "Opening hours:",
    ...describeHours(hours).map((line) => `- ${line}`),
    "",
    "Treatments and prices:",
    ...services.map((service) =>
      [
        `- ${service.name}: ${service.price}`,
        service.duration,
        service.needsConsultation && "needs a consultation first",
        service.about,
      ]
        .filter(Boolean)
        .join("; "),
    ),
    "",
    "Booking:",
    booking.howItWorks && `- ${booking.howItWorks}`,
    booking.consultationFee && `- Consultation fee: ${booking.consultationFee}`,
    booking.payment && `- Payment: ${booking.payment}`,
    questions.length > 0 && "",
    questions.length > 0 && "Common questions:",
    ...questions.map(({ ask, answer }) => `- ${ask} ${answer}`),
  ];
  return lines.filter((line) => line === "" || Boolean(line)).join("\n");
}

/** Things that work but are probably not what the clinic wants. */
export function findWarnings(config) {
  const warnings = [];
  if (/cedar & sage/i.test(config.facts)) {
    warnings.push("clinic.yaml still has details of the sample clinic, Cedar & Sage. Replace them before you go live.");
  }
  if (!config.handover.alertNumber && config.handover.replyFromAlertPhone) {
    warnings.push("No alert number is set, so staff won't hear about handovers or bookings, and can't answer clients.");
  } else if (!config.handover.alertNumber) {
    warnings.push("No alert number is set, so staff must watch the clinic's phone for chats that need them.");
  } else if (!config.handover.alertTemplate) {
    warnings.push("No alert template is set. Alerts will only arrive if the alert phone messaged the clinic in the last 24 hours.");
  }
  if (config.safety.emergencyWords.length === 0) {
    warnings.push("The emergency word list is empty, so urgent messages rely on the AI alone to notice them.");
  }
  return warnings;
}

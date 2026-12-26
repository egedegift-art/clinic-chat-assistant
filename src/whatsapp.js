// Everything that depends on how Meta's WhatsApp Cloud API looks.

import { createHmac, timingSafeEqual } from "node:crypto";
import { setTimeout as sleep } from "node:timers/promises";

export class WhatsAppError extends Error {
  constructor(message, { status, code } = {}) {
    super(message);
    this.name = "WhatsAppError";
    this.status = status;
    this.code = code;
  }
}

/** Meta signs each delivery with the app secret. Anything unsigned is dropped. */
export function isSignedByMeta(rawBody, header, appSecret) {
  const expected = Buffer.from(`sha256=${createHmac("sha256", appSecret).update(rawBody).digest("hex")}`);
  const received = Buffer.from(String(header ?? ""));
  return expected.length === received.length && timingSafeEqual(expected, received);
}

const READABLE = {
  text: (message) => message.text?.body,
  button: (message) => message.button?.text,
  interactive: (message) => message.interactive?.button_reply?.title ?? message.interactive?.list_reply?.title,
  image: (message) => message.image?.caption,
  video: (message) => message.video?.caption,
  document: (message) => message.document?.caption,
};

/** Turns one webhook delivery into a flat list of events for this number. */
export function readWebhook(payload, phoneNumberId) {
  const events = [];
  for (const entry of payload?.entry ?? []) {
    for (const { field, value } of entry.changes ?? []) {
      if (value?.metadata?.phone_number_id !== phoneNumberId) continue;
      const person = (userId, phone) => {
        const profile = value.contacts?.find((contact) => (userId && contact.user_id === userId) || (phone && contact.wa_id === phone));
        return {
          userId: userId ?? profile?.user_id ?? null,
          phone: phone ?? profile?.wa_id ?? null,
          profileName: profile?.profile?.name ?? profile?.profile?.username ?? "",
        };
      };

      if (field === "messages") {
        for (const message of value.messages ?? []) {
          events.push({
            kind: "client-message",
            from: person(message.from_user_id, message.from),
            id: message.id,
            type: message.type,
            body: READABLE[message.type]?.(message) ?? "",
            // Set when the person swiped on an earlier message to answer it.
            answers: message.context?.id ?? null,
            at: Number(message.timestamp) * 1000,
          });
        }
        for (const status of value.statuses ?? []) {
          if (status.status !== "failed") continue;
          const error = status.errors?.[0];
          events.push({ kind: "send-failed", reason: error?.error_data?.details ?? error?.title ?? "no reason given", code: error?.code });
        }
      }

      if (field === "smb_message_echoes") {
        for (const echo of value.message_echoes ?? []) {
          if (echo.type === "revoke" || echo.type === "edit") continue;
          events.push({
            kind: "staff-message",
            to: person(echo.to_user_id, echo.to),
            id: echo.id,
            type: echo.type,
            body: READABLE[echo.type]?.(echo) ?? "",
            at: Number(echo.timestamp) * 1000,
          });
        }
      }
    }
  }
  return events;
}

/**
 * Meta refuses line breaks, tabs and long gaps inside a template's blanks.
 * The full stop goes too, since the template has its own.
 */
const templateText = (text) => String(text).replace(/\s+/g, " ").trim().slice(0, 300).replace(/\.$/, "") || "-";

export function createWhatsApp({ token, phoneNumberId, graphUrl = "https://graph.facebook.com/v26.0", fetch = globalThis.fetch, wait = sleep }) {
  async function call(path, { method = "POST", body, tries = 3 } = {}) {
    for (let attempt = 1; ; attempt += 1) {
      let error;
      try {
        const response = await fetch(`${graphUrl}/${path}`, {
          method,
          headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
          body: body && JSON.stringify(body),
          signal: AbortSignal.timeout(15_000),
        });
        const result = await response.json().catch(() => ({}));
        if (response.ok) return result;
        const { message, code, error_data: data } = result.error ?? {};
        error = new WhatsAppError(data?.details ?? message ?? `WhatsApp answered with status ${response.status}.`, { status: response.status, code });
        if (response.status < 500 && response.status !== 429) throw error;
      } catch (caught) {
        if (caught === error) throw caught;
        error = new WhatsAppError("WhatsApp couldn't be reached.");
      }
      if (attempt >= tries) throw error;
      await wait(500 * 2 ** attempt);
    }
  }

  const address = ({ phone, userId }) => (phone ? { to: phone } : { recipient: userId });
  const send = async (contact, content) => {
    const result = await call(`${phoneNumberId}/messages`, {
      body: { messaging_product: "whatsapp", recipient_type: "individual", ...address(contact), ...content },
    });
    return result.messages?.[0]?.id ?? null;
  };

  return {
    sendText: (contact, body) => send(contact, { type: "text", text: { body, preview_url: false } }),

    sendTemplate: (contact, { name, language, values }) =>
      send(contact, {
        type: "template",
        template: {
          name,
          language: { code: language },
          components: [{ type: "body", parameters: values.map((value) => ({ type: "text", text: templateText(value) })) }],
        },
      }),

    /** Shows blue ticks and "typing…" while the reply is written. */
    showTyping: (messageId) =>
      call(`${phoneNumberId}/messages`, {
        tries: 1,
        body: { messaging_product: "whatsapp", status: "read", message_id: messageId, typing_indicator: { type: "text" } },
      }),

    describeNumber: () => call(`${phoneNumberId}?fields=display_phone_number,verified_name`, { method: "GET" }),
    receiveMessagesFrom: (businessAccountId) => call(`${businessAccountId}/subscribed_apps`),
  };
}

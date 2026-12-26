import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import { test } from "node:test";
import { createWhatsApp, isSignedByMeta, readWebhook } from "../src/whatsapp.js";

const delivery = (field, value, phoneNumberId = "111") => ({
  object: "whatsapp_business_account",
  entry: [{ id: "222", changes: [{ field, value: { messaging_product: "whatsapp", metadata: { phone_number_id: phoneNumberId }, ...value } }] }],
});

test("only deliveries signed with the app secret are accepted", () => {
  const body = Buffer.from('{"a":"é"}');
  const signature = `sha256=${createHmac("sha256", "secret").update(body).digest("hex")}`;
  assert.ok(isSignedByMeta(body, signature, "secret"));
  assert.ok(!isSignedByMeta(body, signature, "other"));
  assert.ok(!isSignedByMeta(Buffer.from("{}"), signature, "secret"));
  assert.ok(!isSignedByMeta(body, undefined, "secret"));
});

test("reads a client's message", () => {
  const [event] = readWebhook(
    delivery("messages", {
      contacts: [{ profile: { name: "Dee" }, wa_id: "15550100123", user_id: "US.1" }],
      messages: [{ from: "15550100123", from_user_id: "US.1", id: "wamid.1", timestamp: "1768230000", type: "text", text: { body: "Hi" } }],
    }),
    "111",
  );
  assert.deepEqual(event, { kind: "client-message", from: { userId: "US.1", phone: "15550100123", profileName: "Dee" }, id: "wamid.1", type: "text", body: "Hi", answers: null, at: 1768230000000 });
});

test("reads a message from a client whose number is hidden", () => {
  const [event] = readWebhook(
    delivery("messages", {
      contacts: [{ profile: { name: "Dee", username: "dee" }, user_id: "US.1" }],
      messages: [{ from_user_id: "US.1", id: "wamid.1", timestamp: "1768230000", type: "text", text: { body: "Hi" } }],
    }),
    "111",
  );
  assert.deepEqual(event.from, { userId: "US.1", phone: null, profileName: "Dee" });
});

test("reads button taps, captions and failed sends", () => {
  const events = readWebhook(
    delivery("messages", {
      messages: [
        { from: "1", id: "a", timestamp: "1", type: "button", button: { text: "Yes please" } },
        { from: "1", id: "b", timestamp: "1", type: "interactive", interactive: { button_reply: { title: "Book" } } },
        { from: "1", id: "c", timestamp: "1", type: "image", image: { caption: "my receipt" } },
        { from: "1", id: "d", timestamp: "1", type: "audio", audio: {} },
      ],
      statuses: [{ status: "delivered" }, { status: "failed", errors: [{ code: 131047, title: "Re-engagement message" }] }],
    }),
    "111",
  );
  assert.deepEqual(events.slice(0, 4).map(({ body }) => body), ["Yes please", "Book", "my receipt", ""]);
  assert.deepEqual(events.slice(4), [{ kind: "send-failed", reason: "Re-engagement message", code: 131047 }]);
});

test("reads what staff type on the clinic's phone, but not their edits", () => {
  const events = readWebhook(
    delivery("smb_message_echoes", {
      message_echoes: [
        { from: "15550100000", to: "15550100123", id: "e1", timestamp: "1", type: "text", text: { body: "Hello" } },
        { from: "15550100000", to: "15550100123", id: "e2", timestamp: "1", type: "edit", edit: {} },
      ],
    }),
    "111",
  );
  assert.equal(events.length, 1);
  assert.equal(events[0].kind, "staff-message");
  assert.equal(events[0].to.phone, "15550100123");
});

test("ignores the clinic's other numbers, and anything unexpected", () => {
  assert.deepEqual(readWebhook(delivery("messages", { messages: [{ from: "1", id: "a", type: "text" }] }, "999"), "111"), []);
  for (const odd of [null, {}, { entry: [{}] }, { entry: [{ changes: [{ field: "messages" }] }] }]) assert.deepEqual(readWebhook(odd, "111"), []);
});

const fakeFetch = (...answers) => {
  const calls = [];
  const fetch = async (url, options) => {
    calls.push({ url, ...options, body: options.body && JSON.parse(options.body) });
    const { status = 200, body = { messages: [{ id: "wamid.9" }] } } = answers.shift() ?? {};
    return new Response(JSON.stringify(body), { status });
  };
  return { fetch, calls };
};
const connect = (fetch) => createWhatsApp({ token: "t", phoneNumberId: "111", fetch, wait: async () => {} });

test("writes to a phone number when there is one, and to the user ID when there isn't", async () => {
  const { fetch, calls } = fakeFetch();
  assert.equal(await connect(fetch).sendText({ phone: "1555", userId: "US.1" }, "Hi"), "wamid.9");
  await connect(fetch).sendText({ phone: null, userId: "US.1" }, "Hi");
  assert.equal(calls[0].body.to, "1555");
  assert.equal(calls[1].body.recipient, "US.1");
  assert.ok(!("to" in calls[1].body));
  assert.match(calls[0].url, /graph\.facebook\.com\/v\d+\.0\/111\/messages$/);
});

test("template blanks have nothing in them that Meta refuses", async () => {
  const { fetch, calls } = fakeFetch();
  await connect(fetch).sendTemplate({ phone: "1555" }, { name: "staff_alert", language: "en_US", values: ["Dee\n\tO", "", "Needs help."] });
  assert.deepEqual(calls[0].body.template.components[0].parameters.map(({ text }) => text), ["Dee O", "-", "Needs help"]);
});

test("tries again when WhatsApp is busy, but not when it says no", async () => {
  const busy = fakeFetch({ status: 503 }, { status: 429 });
  assert.equal(await connect(busy.fetch).sendText({ phone: "1" }, "Hi"), "wamid.9");
  assert.equal(busy.calls.length, 3);
  const refused = fakeFetch({ status: 401, body: { error: { message: "Token expired", code: 190 } } });
  await assert.rejects(connect(refused.fetch).sendText({ phone: "1" }, "Hi"), { message: "Token expired", code: 190 });
  assert.equal(refused.calls.length, 1);
});

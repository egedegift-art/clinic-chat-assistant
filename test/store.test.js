import assert from "node:assert/strict";
import { test } from "node:test";
import { openStore } from "../src/store.js";

test("a phone number and a user ID lead to the same chat", () => {
  const store = openStore();
  const byPhone = store.findOrCreateContact({ phone: "15550100123" });
  const both = store.findOrCreateContact({ phone: "15550100123", userId: "US.1" });
  const byId = store.findOrCreateContact({ userId: "US.1" });
  assert.equal(both.id, byPhone.id);
  assert.equal(byId.id, byPhone.id);
  assert.equal(byId.phone, "15550100123");
});

test("two halves of one chat are joined, and staff quiet time survives", () => {
  const store = openStore();
  const byPhone = store.findOrCreateContact({ phone: "15550100123" });
  const byId = store.findOrCreateContact({ userId: "US.1" });
  store.addMessage({ contactId: byPhone.id, author: "staff", body: "Hello", at: 1 });
  store.updateContact(byPhone.id, { quietUntil: 500, optedOut: true });
  const joined = store.findOrCreateContact({ userId: "US.1", phone: "15550100123" });
  assert.equal(joined.id, byId.id);
  assert.equal(joined.quietUntil, 500);
  assert.equal(joined.optedOut, true);
  assert.equal(store.history(joined.id).length, 1);
});

test("a recycled phone number doesn't open the previous owner's chat", () => {
  const store = openStore();
  const before = store.findOrCreateContact({ userId: "US.1", phone: "15550100123" });
  store.addMessage({ contactId: before.id, author: "client", body: "private", at: 1 });
  const after = store.findOrCreateContact({ userId: "US.2", phone: "15550100123" });
  assert.notEqual(after.id, before.id);
  assert.equal(store.history(after.id).length, 0);
  assert.equal(store.contact(before.id).phone, null);
});

test("the same WhatsApp message is only kept once", () => {
  const store = openStore();
  const { id } = store.findOrCreateContact({ phone: "15550100123" });
  const message = { contactId: id, whatsappId: "wamid.1", author: "client", body: "Hi", at: 1 };
  assert.equal(store.addMessage(message), true);
  assert.equal(store.addMessage(message), false);
});

test("old chats are deleted, but a request to stop follow-ups is remembered", () => {
  const store = openStore();
  const gone = store.findOrCreateContact({ phone: "15550100123" });
  const stopped = store.findOrCreateContact({ phone: "15550100124" });
  for (const { id } of [gone, stopped]) store.addMessage({ contactId: id, author: "client", body: "Hi", at: 1 });
  store.updateContact(stopped.id, { optedOut: true });
  store.deleteOlderThan(100);
  assert.equal(store.contact(gone.id), null);
  assert.equal(store.contact(stopped.id).optedOut, true);
  assert.equal(store.history(stopped.id).length, 0);
});

test("forgetting a client removes the chat and the bookings", () => {
  const store = openStore();
  const { id } = store.findOrCreateContact({ phone: "15550100123" });
  store.addMessage({ contactId: id, author: "client", body: "Hi", at: 1 });
  store.addBooking({ contactId: id, name: "Dana", service: "Facial", day: "Friday", time: "2 PM", at: 1 });
  assert.equal(store.forget("15550100123"), 1);
  assert.equal(store.history(id).length, 0);
  assert.equal(store.bookings().length, 0);
});

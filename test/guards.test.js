import assert from "node:assert/strict";
import { test } from "node:test";
import { checkReply, findAmounts, isEmergency, isOptOut } from "../src/guards.js";
import { draft, sampleConfig } from "./helpers.js";

const config = sampleConfig();
const serious = (reply, changes, more) =>
  checkReply(draft({ reply, ...changes }), config, more)
    .filter((problem) => problem.serious)
    .map(({ text }) => text)
    .join(" ");

test("finds sums of money however they are written", () => {
  assert.deepEqual(findAmounts("$85, 85 dollars, USD 85, $1,200.50 and $12k", "$"), [85, 85, 85, 1200.5, 12000]);
  assert.deepEqual(findAmounts("₦42,000 or 42000 naira or ₦42k", "₦"), [42000, 42000, 42000]);
  assert.deepEqual(findAmounts("R450 or 450 rand, and KSh 1,500", "R"), [450, 450]);
  assert.deepEqual(findAmounts("KSh 1,500", "KSh"), [1500]);
  assert.deepEqual(findAmounts("1.200,50 € or 45€", "€"), [1200.5, 45]);
  assert.deepEqual(findAmounts("20k last, or 2.5k", "₦"), [20000, 2500]);
  assert.deepEqual(findAmounts("60 minutes, 3 rooms, Tuesday 13 at 14:00", "$"), []);
});

test("real prices pass", () => {
  assert.equal(serious("A Hot Stone Massage is $120 for 75 minutes."), "");
  assert.equal(serious("A Light Chemical Peel is from $140, after a $40 consultation."), "");
  assert.equal(serious("A Signature Facial is $85 and a Deep Cleansing Facial is $110."), "");
});

test("invented prices, totals and discounts are stopped", () => {
  assert.match(serious("That is $99."), /\$99 is not a price/);
  assert.match(serious("Both together come to $195."), /\$195/);
  assert.match(serious("I can give you 20% off."), /20%/);
  assert.match(serious("It costs 99 dollars."), /\$99/);
  assert.match(serious("Okay, 20k is fine."), /\$20000/);
});

test("a real price on the wrong treatment is stopped", () => {
  assert.match(serious("A Deep Cleansing Facial is $85."), /not the price of Deep Cleansing Facial/);
  assert.match(serious("Dermal Filler is $120."), /not the price of Dermal Filler/);
});

test("links and long numbers must come from clinic.yaml", () => {
  assert.equal(serious("Here is the map: https://maps.example.com/cedar-and-sage."), "");
  assert.match(serious("Pay at https://pay.example.net/now"), /pay\.example\.net/);
  assert.match(serious("See cedarsage-offers.com"), /cedarsage-offers\.com/);
  assert.match(serious("Our account number is 0123 456 789."), /0123456789/);
  assert.equal(serious("I have you down for 2026-01-13 at 14:00."), "");
});

test("claiming to be a person is stopped, and the truth passes", () => {
  for (const lie of ["I'm a real person.", "I am not a bot!", "I’m not an AI.", "No worry, I be person.", "You're chatting with a human."]) {
    assert.match(serious(lie), /claims to be a person/, lie);
  }
  assert.equal(serious("I'm not a person, I'm the clinic's virtual assistant."), "");
  assert.equal(serious("I'm the clinic's virtual assistant, but a real person can join this chat."), "");
});

test("phrases the clinic never says are stopped as whole words", () => {
  assert.match(serious("Results are guaranteed."), /guaranteed/);
  assert.match(serious("It is 100% safe."), /100% safe/);
  assert.equal(serious("Results are not unguaranteedable."), "");
});

test("a booking needs a treatment, a day, a time and a name", () => {
  const booking = { action: "booking", service: "Swedish Massage", booking_day: "Friday", booking_time: "2 PM" };
  assert.match(serious("Thank you.", booking), /has no name/);
  assert.equal(serious("Thank you.", { ...booking, client_name: "Dana" }), "");
  assert.equal(serious("Thank you.", booking, { knownName: "Dana" }), "");
  assert.match(serious("Thank you.", { ...booking, client_name: "Dana", booking_time: "" }), /no time/);
});

test("a long reply is a matter of style, and an empty one is not", () => {
  const long = checkReply(draft({ reply: "word ".repeat(90) }), config);
  assert.deepEqual(long.map((problem) => problem.serious), [false]);
  assert.match(serious("  "), /empty/);
});

test("emergencies are found despite capitals, curly quotes and punctuation", () => {
  const { emergencyWords } = config.safety;
  assert.ok(isEmergency("Help!! I CAN’T BREATHE", emergencyWords));
  assert.ok(isEmergency("she has chest-pain", emergencyWords));
  assert.ok(!isEmergency("I can't see your location on the map", emergencyWords));
  assert.ok(!isEmergency("I want a chest wax, it's a pain to do at home", emergencyWords));
});

test("emergencies are found with other words in between, and ordinary swelling isn't one", () => {
  const { emergencyWords } = config.safety;
  for (const urgent of ["my lips are swelling so fast and my throat feels tight", "I no fit breathe well", "her tongue is swelling up", "bleeding and it won't stop"]) {
    assert.ok(isEmergency(urgent, emergencyWords), urgent);
  }
  for (const ordinary of ["how long does lip swelling last after filler?", "is the peel tight on the face?", "I passed your place on my way out"]) {
    assert.ok(!isEmergency(ordinary, emergencyWords), ordinary);
  }
});

test("only a message that is just a stop request counts as one", () => {
  assert.ok(isOptOut("STOP."));
  assert.ok(isOptOut("Unsubscribe"));
  assert.ok(!isOptOut("Which bus stop is near you?"));
});

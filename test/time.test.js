import assert from "node:assert/strict";
import { test } from "node:test";
import { HOUR, describeHours, nearestAllowed, openStatus, parseRange } from "../src/time.js";
import { sampleConfig } from "./helpers.js";

const { hours } = sampleConfig();
const zone = "America/New_York";
const status = (at) => openStatus(Date.parse(at), zone, hours);

test("reads opening hours, and refuses impossible ones", () => {
  assert.deepEqual(parseRange("09:00-18:30"), { from: 540, to: 1110 });
  assert.deepEqual(parseRange("00:00-24:00"), { from: 0, to: 1440 });
  assert.equal(parseRange("closed"), null);
  for (const wrong of ["9-6", "18:00-09:00", "09:00-25:00", "", undefined]) assert.throws(() => parseRange(wrong));
});

test("knows whether the clinic is open, in the clinic's own time zone", () => {
  assert.equal(status("2026-01-12T15:00:00Z"), "The clinic is open now, until 18:00 today.");
  assert.equal(status("2026-01-12T12:00:00Z"), "The clinic is closed now. It opens today at 09:00.");
  assert.equal(status("2026-01-13T01:00:00Z"), "The clinic is closed now. It next opens tomorrow, Tuesday, at 09:00.");
  assert.equal(status("2026-01-17T23:00:00Z"), "The clinic is closed now. It next opens on Monday, at 09:00.");
});

test("a clinic that never closes is described that way", () => {
  assert.ok(describeHours({ monday: { from: 0, to: 1440 } }).includes("Monday: open all day"));
});

test("a follow-up due at night moves to the nearest allowed time", () => {
  const lastIn = Date.parse("2026-01-12T06:00:00Z"); // 1 AM, so 20 hours later is 9 PM
  const when = nearestAllowed({
    target: lastIn + 20 * HOUR,
    earliest: lastIn + 12 * HOUR,
    latest: lastIn + 23.5 * HOUR,
    timezone: zone,
    range: { from: 540, to: 1140 },
  });
  assert.equal(new Date(when).toISOString(), "2026-01-12T23:45:00.000Z"); // 6:45 PM
});

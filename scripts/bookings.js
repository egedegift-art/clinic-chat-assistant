// npm run bookings: lists the booking requests, newest first.

import { existsSync } from "node:fs";
import { readSettings } from "../src/settings.js";
import { openStore } from "../src/store.js";
import { localTime } from "../src/time.js";
import { loadConfigOrExit } from "./_shared.js";

const { database } = readSettings();
const { clinic } = loadConfigOrExit();
const bookings = existsSync(database) ? openStore(database).bookings() : [];
if (bookings.length === 0) console.log("There are no booking requests yet.");
for (const { name, service, day, time, at, phone, profileName } of bookings) {
  const reach = phone ? `+${phone}` : `number hidden, WhatsApp name "${profileName}"`;
  console.log(`${name} (${reach}): ${service}, ${day}, ${time}. Asked on ${localTime(at, clinic.timezone).text}.`);
}

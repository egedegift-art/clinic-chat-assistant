// npm run forget -- 15550100123: deletes one client's chat and bookings.

import { existsSync } from "node:fs";
import { readSettings } from "../src/settings.js";
import { openStore } from "../src/store.js";

const who = (process.argv[2] ?? "").replace(/^\+|[\s()]/g, "");
if (!who) {
  console.error("Add the client's number with its country code, like this: npm run forget -- 15550100123");
  process.exit(1);
}
const { database } = readSettings();
const found = existsSync(database) ? openStore(database).forget(who) : 0;
console.log(found > 0 ? "Deleted that client's chat and bookings from this tool." : "No client has that number here.");

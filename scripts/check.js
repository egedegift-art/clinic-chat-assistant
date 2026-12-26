// npm run check: finds mistakes before a client does.

import { findWarnings } from "../src/config.js";
import { readSettings } from "../src/settings.js";
import { loadConfigOrExit } from "./_shared.js";

const config = loadConfigOrExit();
console.log(`clinic.yaml is fine: ${config.clinic.name}, ${config.services.length} treatments.`);

const { missing } = readSettings();
const notes = [...findWarnings(config), ...missing];
if (notes.length > 0) console.log(`\nBefore you go live:\n${notes.map((note) => `- ${note}`).join("\n")}`);
else console.log(".env is filled in. You can go on to: npm run connect");

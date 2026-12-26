// npm run connect: checks the Meta details, and asks Meta to send this
// account's messages to your app. Without that step, nothing arrives.

import { readSettings } from "../src/settings.js";
import { createWhatsApp } from "../src/whatsapp.js";

const settings = readSettings();
if (!settings.token || !settings.phoneNumberId || !settings.businessAccountId) {
  console.error("Fill in WHATSAPP_TOKEN, WHATSAPP_PHONE_NUMBER_ID and WHATSAPP_BUSINESS_ACCOUNT_ID in .env first.");
  process.exit(1);
}
const whatsapp = createWhatsApp(settings);

try {
  const number = await whatsapp.describeNumber();
  console.log(`Found your number: ${number.display_phone_number} (${number.verified_name}).`);
} catch (error) {
  console.error(`Meta didn't accept WHATSAPP_TOKEN or WHATSAPP_PHONE_NUMBER_ID. It says: ${error.message}`);
  process.exit(1);
}
try {
  await whatsapp.receiveMessagesFrom(settings.businessAccountId);
  console.log("Done. Meta will send this account's messages to your app.");
} catch (error) {
  console.error(`Meta didn't accept WHATSAPP_BUSINESS_ACCOUNT_ID. It says: ${error.message}`);
  process.exit(1);
}

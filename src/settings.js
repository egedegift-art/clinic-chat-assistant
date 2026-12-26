// The passwords and IDs in .env.

import { existsSync } from "node:fs";

const REQUIRED = {
  ANTHROPIC_API_KEY: "your Claude API key",
  WHATSAPP_TOKEN: "the access token from Meta",
  WHATSAPP_APP_SECRET: "the app secret from Meta",
  WHATSAPP_PHONE_NUMBER_ID: "the phone number ID from Meta (not the phone number itself)",
  WHATSAPP_VERIFY_TOKEN: "a password you make up",
};

export function readSettings() {
  if (existsSync(".env")) process.loadEnvFile(".env");
  const env = process.env;
  const missing = Object.entries(REQUIRED)
    .filter(([name]) => !env[name]?.trim())
    .map(([name, meaning]) => `${name} is empty in .env. It is ${meaning}.`);
  return {
    missing,
    token: env.WHATSAPP_TOKEN?.trim(),
    appSecret: env.WHATSAPP_APP_SECRET?.trim(),
    phoneNumberId: env.WHATSAPP_PHONE_NUMBER_ID?.trim(),
    businessAccountId: env.WHATSAPP_BUSINESS_ACCOUNT_ID?.trim(),
    verifyToken: env.WHATSAPP_VERIFY_TOKEN?.trim(),
    graphUrl: env.WHATSAPP_API_URL?.trim() || undefined,
    port: Number(env.PORT) || 3000,
    database: `${env.DATA_DIR?.trim() || "data"}/chats.db`,
  };
}

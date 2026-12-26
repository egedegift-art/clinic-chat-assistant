// The web address that WhatsApp delivers messages to.

import { createServer as createHttpServer } from "node:http";
import { isSignedByMeta, readWebhook } from "./whatsapp.js";

const LARGEST_DELIVERY = 3 * 1024 * 1024;

async function readBody(request) {
  const chunks = [];
  let size = 0;
  for await (const chunk of request) {
    size += chunk.length;
    if (size > LARGEST_DELIVERY) return null;
    chunks.push(chunk);
  }
  return Buffer.concat(chunks);
}

export function createServer({ assistant, appSecret, verifyToken, phoneNumberId, log = console }) {
  const answer = (response, status, body = "") => {
    response.writeHead(status, { "Content-Type": "text/plain; charset=utf-8" });
    response.end(body);
  };

  return createHttpServer(async (request, response) => {
    try {
      const url = new URL(request.url, "http://localhost");

      if (request.method === "GET" && url.pathname === "/health") {
        const healthy = assistant.problems().length === 0;
        return answer(response, healthy ? 200 : 503, healthy ? "ok" : "The assistant has a problem. See its log.");
      }

      if (url.pathname !== "/webhook") return answer(response, 404, "Not found");

      // Meta calls this once, to check that the address is really yours.
      if (request.method === "GET") {
        const isMeta = url.searchParams.get("hub.mode") === "subscribe" && url.searchParams.get("hub.verify_token") === verifyToken;
        return isMeta ? answer(response, 200, url.searchParams.get("hub.challenge") ?? "") : answer(response, 403, "Wrong verify token");
      }
      if (request.method !== "POST") return answer(response, 405, "Not allowed");

      const body = await readBody(request);
      if (body === null) return answer(response, 413, "Too large");
      if (!isSignedByMeta(body, request.headers["x-hub-signature-256"], appSecret)) {
        log.warn("Dropped a delivery that Meta did not sign. If this keeps happening, check WHATSAPP_APP_SECRET.");
        return answer(response, 401, "Not signed");
      }
      let payload;
      try {
        payload = JSON.parse(body);
      } catch {
        return answer(response, 400, "Not JSON");
      }
      // Saved before we say 200, so nothing is lost if the program stops here.
      assistant.receive(readWebhook(payload, phoneNumberId));
      return answer(response, 200, "ok");
    } catch (error) {
      log.error("A delivery could not be saved. WhatsApp will try again.", error);
      return answer(response, 500, "Try again");
    }
  });
}

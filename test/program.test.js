// Starts the real program, and stands in for Meta and Claude over HTTP.

import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { createHmac } from "node:crypto";
import { once } from "node:events";
import { mkdtempSync, rmSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, test } from "node:test";
import { fileURLToPath } from "node:url";
import { draft } from "./helpers.js";

const root = fileURLToPath(new URL("..", import.meta.url));
const requests = { meta: [], claude: [] };
let stopReason = "end_turn";
let servers;
let program;
let address;
let data;

async function fakeServer(list, answer) {
  const server = createServer(async (request, response) => {
    const chunks = [];
    for await (const chunk of request) chunks.push(chunk);
    const body = JSON.parse(Buffer.concat(chunks).toString() || "{}");
    list.push({ url: request.url, headers: request.headers, body });
    response.writeHead(200, { "Content-Type": "application/json" });
    response.end(JSON.stringify(answer(body)));
  }).listen(0, "127.0.0.1");
  await once(server, "listening");
  return { server, url: `http://127.0.0.1:${server.address().port}` };
}

const until = async (check) => {
  for (let tries = 0; tries < 200; tries += 1) {
    if (check()) return;
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
  throw new Error("It took too long.");
};

const deliver = (id, body, secret = "app-secret") => {
  const payload = JSON.stringify({
    object: "whatsapp_business_account",
    entry: [{ id: "222", changes: [{ field: "messages", value: { metadata: { phone_number_id: "111" }, contacts: [{ profile: { name: "Dee" }, wa_id: "15550100123", user_id: "US.1" }], messages: [{ from: "15550100123", from_user_id: "US.1", id, timestamp: String(Math.floor(Date.now() / 1000)), type: "text", text: { body } }] } }] }],
  });
  return fetch(`${address}/webhook`, {
    method: "POST",
    headers: { "X-Hub-Signature-256": `sha256=${createHmac("sha256", secret).update(payload).digest("hex")}` },
    body: payload,
  });
};
const replies = () => requests.meta.filter(({ body }) => body.type === "text");

before(async () => {
  const meta = await fakeServer(requests.meta, () => ({ messages: [{ id: `wamid.${requests.meta.length}` }] }));
  const claude = await fakeServer(requests.claude, () => ({
    id: "msg_1",
    type: "message",
    role: "assistant",
    model: "test",
    stop_reason: stopReason,
    usage: { input_tokens: 1, output_tokens: 1 },
    content: [{ type: "thinking", thinking: "", signature: "x" }, { type: "text", text: JSON.stringify(draft({ reply: "A Swedish Massage is $90." })) }],
  }));
  servers = [meta.server, claude.server];
  data = mkdtempSync(join(tmpdir(), "assistant-"));
  const port = 20000 + Math.floor(Math.random() * 20000);
  address = `http://127.0.0.1:${port}`;
  program = spawn(process.execPath, ["--disable-warning=ExperimentalWarning", "src/index.js"], {
    cwd: root,
    stdio: "pipe",
    env: {
      PATH: process.env.PATH,
      PORT: String(port),
      DATA_DIR: data,
      ANTHROPIC_API_KEY: "test-key",
      ANTHROPIC_BASE_URL: claude.url,
      WHATSAPP_API_URL: meta.url,
      WHATSAPP_TOKEN: "meta-token",
      WHATSAPP_APP_SECRET: "app-secret",
      WHATSAPP_PHONE_NUMBER_ID: "111",
      WHATSAPP_VERIFY_TOKEN: "my words",
    },
  });
  let output = "";
  program.stdout.on("data", (chunk) => (output += chunk));
  program.stderr.on("data", (chunk) => (output += chunk));
  await until(() => {
    if (program.exitCode !== null) throw new Error(output);
    return output.includes("is answering for");
  });
});

after(() => {
  program?.kill();
  servers?.forEach((server) => server.close());
  if (data) rmSync(data, { recursive: true, force: true });
});

test("Meta's address check passes with the right token only", async () => {
  const check = (token) => fetch(`${address}/webhook?hub.mode=subscribe&hub.challenge=12345&hub.verify_token=${encodeURIComponent(token)}`);
  const right = await check("my words");
  assert.equal(right.status, 200);
  assert.equal(await right.text(), "12345");
  assert.equal((await check("wrong")).status, 403);
});

test("a delivery that Meta didn't sign is refused", async () => {
  assert.equal((await deliver("wamid.fake", "Hi", "guess")).status, 401);
});

test("a client's message goes in, and Claude's reply comes out on WhatsApp", async () => {
  assert.equal((await deliver("wamid.in", "How much is a massage?")).status, 200);
  await until(() => replies().length === 1);
  const [{ body, headers, url }] = replies();
  assert.equal(url, "/111/messages");
  assert.equal(headers.authorization, "Bearer meta-token");
  assert.equal(body.to, "15550100123");
  assert.equal(body.text.body, "A Swedish Massage is $90.");

  const [request] = requests.claude;
  assert.equal(request.url, "/v1/messages");
  assert.equal(request.headers.authorization, "Bearer test-key");
  assert.equal(request.body.output_config.format.type, "json_schema");
  assert.match(request.body.system[0].text, /Swedish Massage: \$90/);
  assert.deepEqual(request.body.messages, [{ role: "user", content: "How much is a massage?" }]);
  assert.ok(requests.meta.some(({ body: sent }) => sent.typing_indicator && sent.message_id === "wamid.in"));
});

test("when Claude declines, the client gets the standard message instead", async () => {
  stopReason = "refusal";
  await deliver("wamid.in2", "And a facial?");
  await until(() => replies().length === 2);
  assert.match(replies()[1].body.text.body, /A member of our team will reply/);
  stopReason = "end_turn";
});

test("the health page says when something is wrong", async () => {
  assert.equal((await fetch(`${address}/health`)).status, 503);
  assert.equal((await fetch(`${address}/anything-else`)).status, 404);
});

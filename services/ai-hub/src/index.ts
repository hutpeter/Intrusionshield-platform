import { classifyWithOpenAI } from "./openai.js";
import { randomUUID, timingSafeEqual } from "node:crypto";
import { appendFile, readFile } from "node:fs/promises";
import { createServer } from "node:http";

const capability = "wsiat.document-classification";
const fixtures = new Map([
  ["report", { type: "Incident report", text: "Fictional worker incident report describing a warehouse lifting incident." }],
  ["clinic", { type: "Clinical record", text: "Note de consultation fictive décrivant un examen clinique du poignet." }],
  ["followup", { type: "Clinical record", text: "Fictional follow-up clinical note about improvement after wrist treatment." }],
]);
const ledger = process.env.RUBY_AI_USAGE_FILE ?? "ai-usage.ndjson";

const demoPassword = process.env.RUBY_WSIAT_DEMO_PASSWORD;
const openAiEnabled = process.env.RUBY_AI_ADAPTER === "openai";
const model = process.env.RUBY_AI_OPENAI_MODEL;
const apiKey = process.env.OPENAI_API_KEY;
const dailyAttemptLimit = Number(process.env.RUBY_AI_DAILY_ATTEMPT_LIMIT);
if (openAiEnabled && (!Number.isSafeInteger(dailyAttemptLimit) || dailyAttemptLimit < 1)) {
  throw new Error("Set RUBY_AI_DAILY_ATTEMPT_LIMIT to a positive integer for OpenAI mode.");
}
if (openAiEnabled && (!demoPassword || !model || !apiKey)) {
  throw new Error("OpenAI mode requires a demo password, an approved model, and an API key.");
}
const demoRoot = new URL("../../../apps/wsiat-case-preparation/", import.meta.url);
const assets = new Map<string, readonly [string, string]>([
  ["/", ["index.html", "text/html"]],
  ["/case.json", ["case.json", "application/json"]],
  ["/case-record.pdf", ["case-record.pdf", "application/pdf"]],
  ...["review", "evidence", "intake", "conflict-review", "case-archive", "review-pdf"]
    .map((name) => [`/${name}.mjs`, [`${name}.mjs`, "text/javascript"]] as const),
  ["/vendor/pdf-lib.min.js", ["vendor/pdf-lib.min.js", "text/javascript"]],
]);

// Serialize reservations within this local Hub process. The ledger carries them across restarts.
let pendingReservation: Promise<unknown> = Promise.resolve();

function reserveAttempt(recordUsage: (details: object) => Promise<void>) {
  const reservation = pendingReservation.then(async () => {
    const contents = await readFile(ledger, "utf8").catch((error: NodeJS.ErrnoException) => {
      if (error.code === "ENOENT") return "";
      throw error;
    });
    const now = new Date().toISOString();
    const day = now.slice(0, 10);
    const attempts = contents.split("\n").filter(Boolean).map((line) => JSON.parse(line))
      .filter((entry) => entry.adapter === "openai" && entry.outcome === "started"
        && entry.startedAt.startsWith(day));
    if (attempts.length >= dailyAttemptLimit) {
      await recordUsage({ outcome: "blocked", reason: "daily_attempt_limit", completedAt: now });
      return false;
    }
    await recordUsage({ outcome: "started", startedAt: now });
    return true;
  });
  pendingReservation = reservation.catch(() => undefined);
  return reservation;
}

const server = createServer(async (request, response) => {
  const send = (status: number, body: unknown) => {
    response.writeHead(status, { "Content-Type": "application/json", "Cache-Control": "no-store" });
    response.end(JSON.stringify(body));
  };
  if (demoPassword) {
    const expected = Buffer.from(`Basic ${Buffer.from(`reviewer:${demoPassword}`).toString("base64")}`);
    const received = Buffer.from(request.headers.authorization ?? "");
    if (received.length !== expected.length || !timingSafeEqual(received, expected)) {
      response.setHeader("WWW-Authenticate", 'Basic realm="Ruby WSIAT local demo"');
      send(401, { error: "Demo credentials required." });
      return;
    }
    const asset = request.method === "GET" && assets.get(request.url ?? "");
    if (asset) {
      const [file, mime] = asset;
      try {
        const content = await readFile(new URL(file, demoRoot));
        response.writeHead(200, { "Content-Type": mime, "Cache-Control": "no-store" });
        response.end(file === "index.html"
          ? content.toString().replace('data-ai-hub="off"', 'data-ai-hub="fixture"')
          : content);
      } catch {
        send(404, { error: "Demo asset unavailable." });
      }
      return;
    }
  }
  if (request.method !== "POST" || request.url !== "/v1/capabilities/wsiat.document-classification") {
    send(404, { error: "Capability route unavailable." });
    return;
  }
  const requestId = randomUUID();
  const startedAt = new Date().toISOString();
  const fixtureId = request.headers["x-ruby-demo-document"];
  const fixture = typeof fixtureId === "string" ? fixtures.get(fixtureId) : undefined;
  const mode = openAiEnabled ? "openai" : "fixture";
  const context = {
    requestId,
    tenantId: "fictional-wsiat-demo",
    product: "WSIAT",
    capability,
    adapter: mode,
    model: openAiEnabled ? model : undefined,
    policyVersion: "demo-fixtures-v1",
    startedAt,
  };
  const recordUsage = (details: object) =>
    appendFile(ledger, JSON.stringify({ ...context, ...details }) + "\n", { mode: 0o600 });
  let suggestion = fixture?.type;
  let usage;
  try {
    if (fixture && openAiEnabled && model && apiKey) {
      if (!(await reserveAttempt(recordUsage))) {
        send(429, { requestId, error: "The daily AI Hub demo limit has been reached." });
        return;
      }
      try {
        ({ suggestion, usage } = await classifyWithOpenAI(fixture.text, model, apiKey));
      } catch {
        suggestion = undefined;
      }
    }
    await recordUsage({
      outcome: !fixture ? "blocked" : suggestion ? "succeeded" : "failed",
      completedAt: new Date().toISOString(),
      billableUnits: openAiEnabled && fixture ? undefined : 0,
      usage,
    });
  } catch {
    send(503, { requestId, error: "Usage record unavailable." });
    return;
  }
  if (!fixture) {
    send(400, { requestId, error: "Select a registered fictional fixture." });
    return;
  }
  if (!suggestion) {
    send(502, { requestId, error: "Classification provider did not return a valid suggestion." });
    return;
  }
  send(200, { requestId, capability, mode, suggestion, requiresReview: true });
});

server.listen(Number(process.env.RUBY_AI_HUB_PORT ?? 8796), "127.0.0.1");

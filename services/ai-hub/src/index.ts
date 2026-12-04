import { randomUUID, timingSafeEqual } from "node:crypto";
import { appendFile, readFile } from "node:fs/promises";
import { createServer } from "node:http";

const capability = "wsiat.document-classification";
const fixtures = new Map([
  ["report", "Incident report"],
  ["clinic", "Clinical record"],
  ["followup", "Clinical record"],
]);
const ledger = process.env.RUBY_AI_USAGE_FILE ?? "ai-usage.ndjson";

const demoPassword = process.env.RUBY_WSIAT_DEMO_PASSWORD;
const demoRoot = new URL("../../../apps/wsiat-case-preparation/", import.meta.url);
const assets = new Map<string, readonly [string, string]>([
  ["/", ["index.html", "text/html"]],
  ["/case.json", ["case.json", "application/json"]],
  ["/case-record.pdf", ["case-record.pdf", "application/pdf"]],
  ...["review", "evidence", "intake", "conflict-review", "case-archive", "review-pdf"]
    .map((name) => [`/${name}.mjs`, [`${name}.mjs`, "text/javascript"]] as const),
  ["/vendor/pdf-lib.min.js", ["vendor/pdf-lib.min.js", "text/javascript"]],
]);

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
  const suggestion = typeof fixtureId === "string" ? fixtures.get(fixtureId) : undefined;
  try {
    await appendFile(ledger, JSON.stringify({
      requestId,
      tenantId: "fictional-wsiat-demo",
      product: "WSIAT",
      capability,
      adapter: "fixture",
      policyVersion: "demo-fixtures-v1",
      outcome: suggestion ? "succeeded" : "blocked",
      startedAt,
      completedAt: new Date().toISOString(),
      billableUnits: 0,
    }) + "\n", { mode: 0o600 });
  } catch {
    send(503, { requestId, error: "Usage record unavailable." });
    return;
  }
  if (!suggestion) {
    send(400, { requestId, error: "Select a registered fictional fixture." });
    return;
  }
  send(200, { requestId, capability, mode: "fixture", suggestion, requiresReview: true });
});

server.listen(Number(process.env.RUBY_AI_HUB_PORT ?? 8796), "127.0.0.1");

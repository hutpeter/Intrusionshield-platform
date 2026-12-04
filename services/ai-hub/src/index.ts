import { randomUUID } from "node:crypto";
import { appendFile } from "node:fs/promises";
import { createServer } from "node:http";

const capability = "wsiat.document-classification";
const fixtures = new Map([
  ["report", "Incident report"],
  ["clinic", "Clinical record"],
  ["followup", "Clinical record"],
]);
const ledger = process.env.RUBY_AI_USAGE_FILE ?? "ai-usage.ndjson";

const server = createServer(async (request, response) => {
  const send = (status: number, body: unknown) => {
    response.writeHead(status, { "Content-Type": "application/json", "Cache-Control": "no-store" });
    response.end(JSON.stringify(body));
  };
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

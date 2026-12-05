import { fixtures } from "./fixtures.js";

const password = process.env.RUBY_WSIAT_DEMO_PASSWORD;
if (!password) throw new Error("Set RUBY_WSIAT_DEMO_PASSWORD to the local demo password.");
const port = Number(process.env.RUBY_AI_HUB_PORT ?? 8796);
if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error("Invalid local Hub port.");

const base = `http://127.0.0.1:${port}`;
const authorization = `Basic ${Buffer.from(`reviewer:${password}`).toString("base64")}`;
const get = (path: string) => fetch(base + path, {
  headers: { Authorization: authorization },
  signal: AbortSignal.timeout(20_000),
});
const registry = await get("/v1/demo/capabilities");
if (!registry.ok) throw new Error("Could not read the local Hub capability registry.");
const { capabilities } = await registry.json();
const capability = capabilities.find((item: { id: string }) => item.id === "wsiat.document-classification");
if (!capability?.enabled) throw new Error("WSIAT classification is paused or unavailable.");
if (capability.adapter === "openai" && !process.argv.includes("--live")) {
  throw new Error("The Hub uses OpenAI. Pass --live to explicitly run billable evaluation calls.");
}

const results = [];
const counts = { match: 0, mismatch: 0, blocked: 0, failed: 0 };
for (const [fixtureId, { type: expected }] of fixtures) {
  const response = await fetch(`${base}/v1/capabilities/${capability.id}`, {
    method: "POST",
    headers: { Authorization: authorization, "X-Ruby-Demo-Document": fixtureId, "X-Ruby-Demo-Origin": "evaluation" },
    signal: AbortSignal.timeout(20_000),
  });
  const { requestId, suggestion } = await response.json();
  let trace;
  if (requestId) {
    const history = await get(`/v1/demo/requests/${requestId}`);
    if (history.ok) trace = (await history.json()).entries.at(-1);
  }
  const outcome = response.ok ? suggestion === expected ? "match" : "mismatch"
    : [400, 403, 429].includes(response.status) ? "blocked" : "failed";
  counts[outcome]++;
  results.push({
    fixtureId, expected, suggestion, outcome, requestId,
    httpStatus: response.status,
    reason: trace?.reason,
    providerModel: trace?.providerResponse?.model,
    providerLatencyMs: trace?.providerLatencyMs,
    usage: trace?.usage,
    estimatedCostMicros: trace?.estimatedCostMicros,
  });
}
console.log(JSON.stringify({ capability: capability.id, adapter: capability.adapter,
  configuredModel: capability.model, counts, results }, null, 2));
if (counts.match !== fixtures.size) process.exitCode = 1;

import { execFile } from "node:child_process";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { fixtures } from "./fixtures.js";
import { classifyWithOpenAI, documentTypes } from "./openai.js";
import { createHash, randomUUID, timingSafeEqual } from "node:crypto";
import { appendFile, readFile } from "node:fs/promises";
import { createServer } from "node:http";

const classification = {
  id: "wsiat.document-classification",
  product: "WSIAT",
  name: "Document classification",
  lifecycle: "In development",
  policyVersion: "demo-fixtures-v1",
  dataScope: "Built-in fictional records",
  requiresReview: true,
} as const;
const ledger = process.env.RUBY_AI_USAGE_FILE ?? "ai-usage.ndjson";

const demoPassword = process.env.RUBY_WSIAT_DEMO_PASSWORD;
const classificationSetting = process.env.RUBY_AI_WSIAT_CLASSIFICATION_ENABLED ?? "true";
if (classificationSetting !== "true" && classificationSetting !== "false") {
  throw new Error("Set RUBY_AI_WSIAT_CLASSIFICATION_ENABLED to true or false.");
}
const classificationEnabled = classificationSetting === "true";
const openAiEnabled = process.env.RUBY_AI_ADAPTER === "openai";
const model = process.env.RUBY_AI_OPENAI_MODEL;
const inputRate = process.env.RUBY_AI_INPUT_USD_PER_MILLION;
const outputRate = process.env.RUBY_AI_OUTPUT_USD_PER_MILLION;
const cachedRate = process.env.RUBY_AI_CACHED_INPUT_USD_PER_MILLION;
const pricing = inputRate !== undefined && outputRate !== undefined ? {
  currency: "USD",
  inputPerMillion: Number(inputRate),
  outputPerMillion: Number(outputRate),
  cachedInputPerMillion: cachedRate === undefined ? undefined : Number(cachedRate),
} : undefined;
if ((inputRate !== undefined || outputRate !== undefined) && (!pricing
    || !inputRate?.trim() || !outputRate?.trim()
    || ![pricing.inputPerMillion, pricing.outputPerMillion].every((rate) => Number.isFinite(rate) && rate >= 0))) {
  throw new Error("Configure both token prices as nonnegative USD amounts per million tokens.");
}
if (cachedRate !== undefined && (!pricing || !cachedRate.trim()
    || !Number.isFinite(pricing.cachedInputPerMillion) || Number(cachedRate) < 0)) {
  throw new Error("Configure a nonnegative cached input rate along with both standard token rates.");
}
function readUsdThreshold(name: string) {
  const value = process.env[name];
  if (value === undefined) return null;
  const amount = Number(value);
  const micros = Math.round(amount * 1_000_000);
  if (!Number.isSafeInteger(micros) || amount < 0.000001) {
    throw new Error(`Set ${name} to a positive USD amount of at least one millionth.`);
  }
  return micros;
}
const costWarningMicros = readUsdThreshold("RUBY_AI_DAILY_COST_WARNING_USD");
const costStopMicros = readUsdThreshold("RUBY_AI_DAILY_COST_STOP_USD");
if (openAiEnabled && costStopMicros !== null && !pricing) {
  throw new Error("Configure standard token rates to enable the recorded-cost stop.");
}
const apiKey = process.env.OPENAI_API_KEY;
const dailyAttemptLimit = Number(process.env.RUBY_AI_DAILY_ATTEMPT_LIMIT);
const warningPercent = Number(process.env.RUBY_AI_DAILY_ATTEMPT_WARNING_PERCENT ?? 80);
if (openAiEnabled && (!Number.isInteger(warningPercent) || warningPercent < 1 || warningPercent > 100)) {
  throw new Error("Set RUBY_AI_DAILY_ATTEMPT_WARNING_PERCENT to a whole percentage from 1 to 100.");
}
if (openAiEnabled && (!Number.isSafeInteger(dailyAttemptLimit) || dailyAttemptLimit < 1)) {
  throw new Error("Set RUBY_AI_DAILY_ATTEMPT_LIMIT to a positive integer for OpenAI mode.");
}
if (openAiEnabled && (!demoPassword || !model || !apiKey)) {
  throw new Error("OpenAI mode requires a demo password, an approved model, and an API key.");
}
const demoRoot = new URL("../../../apps/wsiat-case-preparation/", import.meta.url);
const downloadableFixtures = [
  { id: "report", title: "Incident report", file: "fictional-incident-report.pdf" },
  { id: "clinic", title: "Consultation note", file: "fictional-consultation.pdf" },
  { id: "followup", title: "Follow-up note", file: "fictional-follow-up.pdf" },
  { id: "letter", title: "Correspondence", file: "fictional-correspondence.pdf" },
  { id: "inventory", title: "Inventory record", file: "fictional-inventory.pdf" },
];
const processCase = promisify(execFile);
let processingCase: Promise<{ stdout: string; stderr: string }> | undefined;
const assets = new Map<string, readonly [string, string]>([
  ["/", ["index.html", "text/html"]],
  ["/case.json", ["case.json", "application/json"]],
  ["/fictional-handwritten-consultation.pdf", ["fictional-handwritten-consultation.pdf", "application/pdf"]],
  ["/fictional-scanned-consultation-fr.pdf", ["fictional-scanned-consultation-fr.pdf", "application/pdf"]],
  ["/fictional-scanned-physiotherapy.pdf", ["fictional-scanned-physiotherapy.pdf", "application/pdf"]],
  ["/case-record.pdf", ["case-record.pdf", "application/pdf"]],
  ...downloadableFixtures.map(({ file }) => [`/${file}`, [file, "application/pdf"]] as const),
  ...["review", "evidence", "intake", "conflict-review", "case-archive", "review-pdf", "hub-suggestion", "bid-processing"]
    .map((name) => [`/${name}.mjs`, [`${name}.mjs`, "text/javascript"]] as const),
  ["/vendor/pdf-lib.min.js", ["vendor/pdf-lib.min.js", "text/javascript"]],
]);

interface UsageEntry {
  requestId: string;
  tenantId: string;
  capability: string;
  policyVersion: string;
  model?: string;
  reason?: string;
  adapter: string;
  outcome: string;
  startedAt: string;
  completedAt?: string;
  usage?: { inputTokens: number; outputTokens: number; cachedInputTokens?: number };
  estimatedCostMicros?: number;
  pricing?: typeof pricing;
  providerLatencyMs?: number;
  suggestion?: string;
  fixtureId?: string;
  origin?: "reviewer" | "evaluation";
  reviewerType?: string;
  feedback?: "accepted" | "corrected";
  providerResponse?: Awaited<ReturnType<typeof classifyWithOpenAI>>["providerResponse"];
}

async function readUsage(): Promise<UsageEntry[]> {
  const contents = await readFile(ledger, "utf8").catch((error: NodeJS.ErrnoException) => {
    if (error.code === "ENOENT") return "";
    throw error;
  });
  return contents.split("\n").filter(Boolean).map((line) => JSON.parse(line));
}

function reportingDay(entry: UsageEntry) {
  return (entry.feedback ? entry.startedAt : entry.completedAt)?.slice(0, 10);
}

function usageTotals(entries: UsageEntry[], from: string, through: string) {
  const totals = { succeeded: 0, failed: 0, blocked: 0, inputTokens: 0, outputTokens: 0, tokenReports: 0, cachedInputTokens: 0, cacheReports: 0, estimatedCostMicros: 0, costReports: 0 };
  const feedback = { accepted: 0, corrected: 0 };
  let latencyTotal = 0;
  let maxProviderLatencyMs = 0;
  let latencyReports = 0;
  for (const entry of entries) {
    const day = reportingDay(entry);
    if (!day || day < from || day > through) continue;
    if (entry.feedback) {
      feedback[entry.feedback]++;
      continue;
    }
    if (entry.outcome === "succeeded" || entry.outcome === "failed" || entry.outcome === "blocked") {
      totals[entry.outcome]++;
    }
    if (entry.providerLatencyMs !== undefined) {
      latencyTotal += entry.providerLatencyMs;
      maxProviderLatencyMs = Math.max(maxProviderLatencyMs, entry.providerLatencyMs);
      latencyReports++;
    }
    if (entry.estimatedCostMicros !== undefined) {
      totals.estimatedCostMicros += entry.estimatedCostMicros;
      totals.costReports++;
    }
    if (entry.usage) {
      totals.inputTokens += entry.usage.inputTokens;
      totals.outputTokens += entry.usage.outputTokens;
      totals.tokenReports++;
      if (entry.usage.cachedInputTokens !== undefined) {
        totals.cachedInputTokens += entry.usage.cachedInputTokens;
        totals.cacheReports++;
      }
    }
  }
  return {
    ...totals,
    feedback,
    latencyReports,
    averageProviderLatencyMs: latencyReports ? Math.round(latencyTotal / latencyReports) : null,
    maxProviderLatencyMs: latencyReports ? maxProviderLatencyMs : null,
  };
}

function csvCell(value: string | number) {
  if (typeof value === "number") return String(value);
  const safe = /^[\s]*[=+@-]|^[\t\r\n]/.test(value) ? "'" + value : value;
  return /[",\r\n]/.test(safe) ? '"' + safe.replaceAll('"', '""') + '"' : safe;
}

function isUtcDay(value: string) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const parsed = new Date(value + "T00:00:00Z");
  return !Number.isNaN(parsed.valueOf()) && parsed.toISOString().slice(0, 10) === value;
}

function countAttempts(entries: UsageEntry[], day: string) {
  return entries.filter((entry) => entry.adapter === "openai" && entry.outcome === "started"
    && entry.startedAt.startsWith(day)).length;
}

// Serialize ledger decisions that depend on the previous records in this local process.
let pendingLedgerDecision: Promise<unknown> = Promise.resolve();

function decideFromLedger<T>(action: () => Promise<T>) {
  const decision = pendingLedgerDecision.then(action);
  pendingLedgerDecision = decision.catch(() => undefined);
  return decision;
}

function reserveAttempt(recordUsage: (details: object) => Promise<void>) {
  return decideFromLedger(async () => {
    const entries = await readUsage();
    const now = new Date().toISOString();
    const day = now.slice(0, 10);
    const { estimatedCostMicros } = usageTotals(entries, day, day);
    const reason = costStopMicros !== null && estimatedCostMicros >= costStopMicros
      ? "daily_recorded_cost_stop"
      : countAttempts(entries, day) >= dailyAttemptLimit ? "daily_attempt_limit" : undefined;
    if (reason) {
      await recordUsage({ outcome: "blocked", reason, completedAt: now, billableUnits: 0 });
      return reason;
    }
    await recordUsage({ outcome: "started", startedAt: now });
  });
}

export const server = createServer(async (request, response) => {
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
    if (request.method === "POST" && request.url === "/v1/demo/process-case"
        && request.headers["x-ruby-demo-case"] === "DEMO-WSIAT-001") {
      try {
        processingCase ??= processCase("python3", [
          fileURLToPath(new URL("process_bid_case.py", demoRoot)),
        ], { timeout: 60_000, maxBuffer: 256_000, encoding: "utf8" }).finally(() => {
          processingCase = undefined;
        });
        const { stdout } = await processingCase;
        send(200, JSON.parse(stdout));
      } catch {
        send(503, { error: "Local case processing unavailable." });
      }
      return;
    }
    if (request.method === "GET" && request.url === "/v1/demo/fixtures") {
      try {
        const records = await Promise.all(downloadableFixtures.map(async (fixture) => {
          const bytes = await readFile(new URL(fixture.file, demoRoot));
          return { ...fixture, fingerprint: createHash("sha256").update(bytes).digest("hex") };
        }));
        send(200, { fixtures: records });
      } catch {
        send(503, { error: "Fictional sample PDFs are unavailable." });
      }
      return;
    }
    if (request.method === "GET" && request.url === "/v1/demo/capabilities") {
      send(200, {
        settings: {
          "Access": "Password-protected local demo",
          "Processing scope": "Built-in fictional records",
          "Reviewer confirmation": "Required",
          "Usage and audit": "Ruby-owned local metadata ledger",
          "Daily OpenAI attempt limit": openAiEnabled ? String(dailyAttemptLimit) : "Fixture mode",
          "Attempt warning": openAiEnabled ? `${warningPercent}%` : "Fixture mode",
          "Recorded-cost stop": openAiEnabled && costStopMicros !== null
            ? `USD ${(costStopMicros / 1_000_000).toFixed(6)}` : "Disabled",
        },
        capabilities: [{
        ...classification,
        enabled: classificationEnabled,
        adapter: openAiEnabled ? "openai" : "fixture",
        technology: openAiEnabled ? "Generative AI" : "Fixture lookup",
        model: openAiEnabled ? model : undefined,
      }] });
      return;
    }
    if (request.method === "GET" && request.url === "/v1/demo/pending-reviews") {
      try {
        const entries = (await readUsage()).filter((entry) =>
          entry.tenantId === "fictional-wsiat-demo" && entry.capability === classification.id);
        const reviewed = new Set(entries.filter((entry) => entry.feedback).map((entry) => entry.requestId));
        const pending = entries.filter((entry) =>
          entry.outcome === "succeeded" && entry.suggestion && entry.origin !== "evaluation"
          && !reviewed.has(entry.requestId));
        send(200, {
          total: pending.length,
          requests: pending.slice(-20).reverse().map((entry) => ({
            requestId: entry.requestId, fixtureId: entry.fixtureId, suggestion: entry.suggestion,
            completedAt: entry.completedAt, adapter: entry.adapter, model: entry.model,
          })),
        });
      } catch {
        send(503, { error: "Pending reviews unavailable." });
      }
      return;
    }
    if (request.method === "GET" && request.url === "/v1/demo/usage") {
      try {
        const entries = await readUsage();
        const day = new Date().toISOString().slice(0, 10);
        const totals = usageTotals(entries, day, day);
        const attempts = countAttempts(entries, day);
        const remaining = openAiEnabled ? Math.max(0, dailyAttemptLimit - attempts) : null;
        const capStatus = remaining === null ? "fixture"
          : remaining === 0 ? "reached"
            : attempts / dailyAttemptLimit >= warningPercent / 100 ? "warning" : "available";
        const finalizedProviderCalls = entries.filter((entry) =>
          reportingDay(entry) === day && entry.adapter === "openai"
          && (entry.outcome === "succeeded" || entry.outcome === "failed")).length;
        const costWarningReached = costWarningMicros !== null
          && totals.costReports > 0 && totals.estimatedCostMicros >= costWarningMicros;
        send(200, { day, ...totals, attempts, remaining, capStatus,
          finalizedProviderCalls, costWarningMicros, costWarningReached,
          costStopMicros: openAiEnabled ? costStopMicros : null,
          costStopReached: openAiEnabled && costStopMicros !== null
            && totals.estimatedCostMicros >= costStopMicros,
          limit: openAiEnabled ? dailyAttemptLimit : null,
          warningPercent: openAiEnabled ? warningPercent : null });

      } catch {
        send(503, { error: "Usage summary unavailable." });
      }
      return;
    }
    if (request.method === "GET" && request.url?.startsWith("/v1/demo/usage.csv?")) {
      const query = new URLSearchParams(request.url.split("?")[1]);
      const from = query.get("from") ?? "";
      const through = query.get("through") ?? "";
      const grouping = query.get("group") ?? "total";
      if (!isUtcDay(from) || !isUtcDay(through) || from > through || !["total", "model", "origin"].includes(grouping)) {
        send(400, { error: "Enter a valid UTC date range." });
        return;
      }
      try {
        const entries = await readUsage();
        const groups = new Map<string, UsageEntry[]>();
        if (grouping !== "total") {
          for (const entry of entries) {
            const day = reportingDay(entry);
            if (!day || day < from || day > through) continue;
            const key = JSON.stringify(grouping === "model"
              ? [entry.adapter ?? "Unknown", entry.model ?? ""]
              : [entry.origin ?? "Unspecified"]);
            if (!groups.has(key)) groups.set(key, []);
            groups.get(key)?.push(entry);
          }
        } else {
          groups.set("[]", entries);
        }
        const dimensions = grouping === "model" ? ["adapter", "configured_model"]
          : grouping === "origin" ? ["request_origin"] : [];
        const rows = [...groups.entries()].sort(([first], [second]) => first.localeCompare(second))
          .map(([key, records]) => {
            const totals = usageTotals(records, from, through);
            const labels: string[] = JSON.parse(key);
            return [from, through, ...labels, totals.succeeded, totals.failed, totals.blocked,
              totals.inputTokens, totals.outputTokens, totals.tokenReports, totals.cachedInputTokens,
              totals.cacheReports, totals.costReports ? (totals.estimatedCostMicros / 1_000_000).toFixed(6) : "",
              totals.costReports, totals.latencyReports, totals.averageProviderLatencyMs ?? "",
              totals.maxProviderLatencyMs ?? "", totals.feedback.accepted, totals.feedback.corrected];
          });
        const csv = [
          ["from_utc", "through_utc", ...dimensions, "succeeded", "failed", "blocked",
            "input_tokens", "output_tokens", "token_reports", "cached_input_tokens",
            "cache_reports", "estimated_usd", "priced_requests", "latency_reports",
            "average_provider_latency_ms", "max_provider_latency_ms", "reviewer_accepted", "reviewer_corrected"],
          ...rows,
        ].map((row) => row.map(csvCell).join(",")).join("\r\n") + "\r\n";
        response.writeHead(200, {
          "Content-Type": "text/csv; charset=utf-8",
          "Content-Disposition": `attachment; filename="ruby-ai-usage-${from}-${through}.csv"`,
          "Cache-Control": "no-store",
        });
        response.end(csv);
      } catch {
        send(503, { error: "Usage export unavailable." });
      }
      return;
    }
    const trace = /^\/v1\/demo\/requests\/([0-9a-f-]{36})$/.exec(request.url ?? "");
    if (request.method === "POST" && trace) {
      const reviewerType = request.headers["x-ruby-review-type"];
      if (typeof reviewerType !== "string" || !documentTypes.includes(reviewerType)) {
        send(400, { error: "Select a supported document type." });
        return;
      }
      try {
        const result = await decideFromLedger(async () => {
          const entries = (await readUsage()).filter((entry) =>
            entry.requestId === trace[1] && entry.tenantId === "fictional-wsiat-demo"
            && entry.capability === classification.id);
          const original = entries.find((entry) => entry.outcome === "succeeded" && entry.suggestion && entry.origin !== "evaluation");
          if (!original) return { status: 404, error: "No reviewable suggestion for this request." };
          const existing = entries.find((entry) => entry.feedback);
          if (existing && existing.reviewerType !== reviewerType) {
            return { status: 409, error: "Feedback is already recorded for this request." };
          }
          const feedback = reviewerType === original.suggestion ? "accepted" : "corrected";
          if (!existing) {
            await appendFile(ledger, JSON.stringify({
              requestId: original.requestId, tenantId: original.tenantId, capability: original.capability,
              adapter: original.adapter, model: original.model, policyVersion: original.policyVersion,
              origin: original.origin,
              outcome: "reviewed", startedAt: new Date().toISOString(),
              suggestion: original.suggestion, reviewerType, feedback,
            }) + "\n", { mode: 0o600 });
          }
          return { status: 200, feedback };
        });
        send(result.status, { requestId: trace[1], feedback: result.feedback, error: result.error });
      } catch {
        send(503, { error: "Could not record feedback." });
      }
      return;
    }
    if (request.method === "GET" && trace) {
      try {
        const entries = (await readUsage()).filter((entry) =>
          entry.requestId === trace[1] && entry.tenantId === "fictional-wsiat-demo");
        if (!entries.length) {
          send(404, { error: "Request not found." });
          return;
        }
        send(200, { requestId: trace[1], entries: entries.map((entry) => ({
          capability: entry.capability,
          adapter: entry.adapter,
          model: entry.model,
          policyVersion: entry.policyVersion,
          outcome: entry.outcome,
          reason: entry.reason,
          suggestion: entry.suggestion,
          origin: entry.origin,
          reviewerType: entry.reviewerType,
          feedback: entry.feedback,
          startedAt: entry.startedAt,
          completedAt: entry.completedAt,
          usage: entry.usage,
          estimatedCostMicros: entry.estimatedCostMicros,
          pricing: entry.pricing,
          providerResponse: entry.providerResponse,
          providerLatencyMs: entry.providerLatencyMs,
        })) });
      } catch {
        send(503, { error: "Request history unavailable." });
      }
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
  if (request.method !== "POST" || request.url !== `/v1/capabilities/${classification.id}`) {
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
    product: classification.product,
    capability: classification.id,
    adapter: mode,
    origin: request.headers["x-ruby-demo-origin"] === "evaluation" ? "evaluation" : "reviewer",
    model: openAiEnabled ? model : undefined,
    policyVersion: classification.policyVersion,
    startedAt,
  };
  const recordUsage = (details: object) =>
    appendFile(ledger, JSON.stringify({ ...context, ...details }) + "\n", { mode: 0o600 });
  let suggestion = fixture?.type;
  let usage;
  let providerResponse;
  let providerLatencyMs;
  let reason = fixture ? undefined : "unknown_fixture";
  try {
    if (!classificationEnabled) {
      await recordUsage({
        outcome: "blocked",
        reason: "capability_disabled",
        completedAt: new Date().toISOString(),
        billableUnits: 0,
      });
      send(403, { requestId, code: "capability_disabled", error: "AI Hub classification is paused." });
      return;
    }
    if (fixture && openAiEnabled && model && apiKey) {
      const blockedBy = await reserveAttempt(recordUsage);
      if (blockedBy) {
        send(429, { requestId, code: blockedBy, error: blockedBy === "daily_recorded_cost_stop"
          ? "The daily recorded-cost stop has been reached."
          : "The daily AI Hub demo limit has been reached." });
        return;
      }
      const dispatchedAt = performance.now();
      try {
        ({ suggestion, usage, providerResponse } = await classifyWithOpenAI(fixture.text, model, apiKey));
        if (!suggestion) reason = providerResponse.httpStatus >= 400
          ? "provider_http_error" : "invalid_provider_output";
      } catch (error) {
        reason = error instanceof Error && error.name === "TimeoutError"
          ? "provider_timeout" : "provider_transport_error";
        suggestion = undefined;
      } finally {
        providerLatencyMs = Math.round(performance.now() - dispatchedAt);
      }
    }
    const cachedTokens = usage?.cachedInputTokens ?? 0;
    const rawEstimate = pricing && usage
      && (pricing.cachedInputPerMillion === undefined || usage.cachedInputTokens !== undefined)
      ? Math.round((usage.inputTokens - cachedTokens) * pricing.inputPerMillion
        + cachedTokens * (pricing.cachedInputPerMillion ?? pricing.inputPerMillion)
        + usage.outputTokens * pricing.outputPerMillion)
      : undefined;
    const estimatedCostMicros = rawEstimate !== undefined && Number.isSafeInteger(rawEstimate)
      ? rawEstimate : undefined;
    await recordUsage({
      outcome: !fixture ? "blocked" : suggestion ? "succeeded" : "failed",
      reason,
      completedAt: new Date().toISOString(),
      billableUnits: openAiEnabled && fixture ? undefined : 0,
      usage,
      providerResponse,
      providerLatencyMs,
      suggestion,
      fixtureId: fixture && typeof fixtureId === "string" ? fixtureId : undefined,
      estimatedCostMicros,
      pricing: estimatedCostMicros !== undefined ? pricing : undefined,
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
  send(200, { requestId, capability: classification.id, mode, suggestion, requiresReview: classification.requiresReview });
});

server.listen(Number(process.env.RUBY_AI_HUB_PORT ?? 8796), "127.0.0.1");

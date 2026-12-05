import { execFile } from "node:child_process";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import assert from "node:assert/strict";
import { once } from "node:events";
import { mkdir, mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";

const classify = "/v1/capabilities/wsiat.document-classification";
const authorization = "Basic " + Buffer.from("reviewer:test-password").toString("base64");
const client = fetch;
let instance = 0;

async function demo(t, options, provider) {
  const directory = await mkdtemp(join(tmpdir(), "ruby-ai-hub-test-"));
  const ledger = join(directory, "usage.ndjson");
  const settings = {
    RUBY_AI_HUB_PORT: "0",
    RUBY_AI_USAGE_FILE: ledger,
    RUBY_WSIAT_DEMO_PASSWORD: "test-password",
    RUBY_AI_ADAPTER: "openai",
    RUBY_AI_OPENAI_MODEL: "test-alias",
    OPENAI_API_KEY: "test-key",
    RUBY_AI_DAILY_ATTEMPT_LIMIT: "2",
    RUBY_AI_DAILY_ATTEMPT_WARNING_PERCENT: "50",
    RUBY_AI_DAILY_COST_WARNING_USD: "0.0001",
    RUBY_AI_WSIAT_CLASSIFICATION_ENABLED: "true",
    RUBY_AI_INPUT_USD_PER_MILLION: "2.5",
    RUBY_AI_OUTPUT_USD_PER_MILLION: "10",
    RUBY_AI_CACHED_INPUT_USD_PER_MILLION: "0.5",
    ...options,
  };
  const prior = Object.fromEntries(Object.keys(settings).map((key) => [key, process.env[key]]));
  Object.assign(process.env, settings);
  t.after(() => {
    for (const [key, value] of Object.entries(prior)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  });
  t.mock.method(globalThis, "fetch", provider);
  t.after(() => rm(directory, { recursive: true, force: true }));
  const { server } = await import(`../dist/index.js?test=${++instance}`);
  t.after(() => new Promise((resolve, reject) => server.close((error) => error ? reject(error) : resolve())));
  if (!server.listening) await once(server, "listening");
  const base = `http://127.0.0.1:${server.address().port}`;
  return {
    ledger,
    port: server.address().port,
    request: (path, options) => client(base + path, {
      ...options,
      headers: { Authorization: authorization, ...options?.headers },
    }),
  };
}

function classifyFixture(request, id = "clinic") {
  return request(classify, { method: "POST", headers: { "X-Ruby-Demo-Document": id } });
}

test("classifies a fixture, records provider evidence, and caps subsequent attempts", async (t) => {
  let calls = 0;
  const { request, ledger } = await demo(t, {}, async (url, options) => {
    assert.equal(url, "https://api.openai.com/v1/responses");
    const payload = JSON.parse(options.body);
    assert.equal(payload.store, false);
    assert.match(payload.input, /fictive/);
    if (++calls === 2) return Response.json({ privateBody: "do not log" }, { status: 429 });
    return Response.json({
      status: "completed",
      model: "test-version",
      id: "resp_fixture",
      usage: { input_tokens: 20, output_tokens: 8, input_tokens_details: { cached_tokens: 10 } },
      output: [{ content: [{ type: "output_text", text: '{"type":"Clinical record"}' }] }],
    }, { headers: { "x-request-id": "req_fixture" } });
  });

  assert.equal((await request("/v1/demo/usage", { headers: { Authorization: "" } })).status, 401);
  assert.equal((await classifyFixture(request, "unknown")).status, 400);
  const success = await classifyFixture(request);
  assert.equal(success.status, 200);
  const suggestion = await success.json();
  assert.equal(suggestion.suggestion, "Clinical record");
  assert.equal(suggestion.requiresReview, true);
  const warning = await (await request("/v1/demo/usage")).json();
  assert.deepEqual([warning.capStatus, warning.remaining, warning.warningPercent], ["warning", 1, 50]);
  const failed = await classifyFixture(request);
  assert.equal(failed.status, 502);
  const { requestId } = await failed.json();
  assert.equal((await classifyFixture(request)).status, 429);
  assert.equal(calls, 2);

  const trace = async (id) => (await (await request(`/v1/demo/requests/${id}`)).json()).entries.at(-1);
  const entry = await trace(suggestion.requestId);
  assert.equal(entry.providerResponse.model, "test-version");
  assert.equal(entry.providerResponse.requestId, "req_fixture");
  assert.equal(entry.estimatedCostMicros, 110);
  assert.equal((await trace(requestId)).reason, "provider_http_error");
  assert.doesNotMatch(await readFile(ledger, "utf8"), /do not log|fictive|test-key/);

  const usage = await (await request("/v1/demo/usage")).json();
  assert.deepEqual([usage.succeeded, usage.failed, usage.blocked, usage.attempts], [1, 1, 2, 2]);
  assert.equal(usage.latencyReports, 2);
  assert.deepEqual([usage.costReports, usage.finalizedProviderCalls], [1, 2]);
  assert.equal(usage.costWarningMicros, 100);
  assert.equal(usage.costWarningReached, true);
  assert.deepEqual([usage.capStatus, usage.remaining], ["reached", 0]);
  assert.equal(usage.cachedInputTokens, 10);
  const csv = await request(`/v1/demo/usage.csv?from=${usage.day}&through=${usage.day}&group=model`);
  assert.equal(csv.status, 200);
  assert.match(await csv.text(), /openai,test-alias,1,1,2,20,8,1,10,1,0\.000110,1,2,/);
});

test("paused classification records the policy decision without provider dispatch", async (t) => {
  const { request } = await demo(t, { RUBY_AI_WSIAT_CLASSIFICATION_ENABLED: "false" },
    () => assert.fail("Paused classification dispatched a provider request"));
  const response = await classifyFixture(request);
  assert.equal(response.status, 403);
  const { requestId } = await response.json();
  const { entries } = await (await request(`/v1/demo/requests/${requestId}`)).json();
  assert.equal(entries.length, 1);
  assert.equal(entries[0].reason, "capability_disabled");
  const usage = await (await request("/v1/demo/usage")).json();
  assert.equal(usage.attempts, 0);
  assert.equal(usage.blocked, 1);
});

test("distinguishes invalid output from timeouts and retains trace metadata", async (t) => {
  let calls = 0;
  const { request } = await demo(t, {}, async () => {
    if (++calls === 1) return Response.json({ status: "completed", id: "resp_invalid",
      output: [{ content: [{ type: "output_text", text: '{"type":"Invented type"}' }] }],
    });
    throw new DOMException("Simulated timeout", "TimeoutError");
  });
  for (const reason of ["invalid_provider_output", "provider_timeout"]) {
    const response = await classifyFixture(request);
    assert.equal(response.status, 502);
    const { requestId } = await response.json();
    const { entries } = await (await request(`/v1/demo/requests/${requestId}`)).json();
    assert.equal(entries.at(-1).reason, reason);
    assert.equal(typeof entries.at(-1).providerLatencyMs, "number");
  }
});

test("fails closed when a provider attempt cannot be written to the ledger", async (t) => {
  let attempted = false;
  const { request, ledger } = await demo(t, {}, () => { attempted = true; });
  await rm(ledger, { force: true });
  await mkdir(ledger);
  assert.equal((await classifyFixture(request)).status, 503);
  assert.equal(attempted, false);
});

test("evaluates every fixture and correlates the report with the Hub ledger", async (t) => {
  const { port, ledger, request } = await demo(t, { RUBY_AI_ADAPTER: "fixture" },
    () => assert.fail("Fixture evaluation dispatched a provider request"));
  const script = fileURLToPath(new URL("../dist/evaluate.js", import.meta.url));
  const { stdout } = await promisify(execFile)(process.execPath, [script], {
    env: { ...process.env, RUBY_AI_HUB_PORT: String(port) },
  });
  const report = JSON.parse(stdout);
  assert.deepEqual(report.counts, { match: 5, mismatch: 0, blocked: 0, failed: 0 });
  assert.equal(new Set(report.results.map((item) => item.expected)).size, 4);
  const records = (await readFile(ledger, "utf8")).trim().split("\n").map(JSON.parse);
  assert.deepEqual(report.results.map((result) => result.requestId), records.map((row) => row.requestId));
  assert.ok(records.every((row) => row.origin === "evaluation"));
  assert.deepEqual(await (await request("/v1/demo/pending-reviews")).json(), { total: 0, requests: [] });
  const path = `/v1/demo/requests/${report.results[0].requestId}`;
  assert.equal((await request(path, { method: "POST", headers: { "X-Ruby-Review-Type": "Other" } })).status, 404);
  const usage = await (await request("/v1/demo/usage")).json();
  assert.equal(usage.succeeded, 5);
  const csv = await request(`/v1/demo/usage.csv?from=${usage.day}&through=${usage.day}&group=origin`);
  assert.match(await csv.text(), /,evaluation,5,0,0,/);
});

test("requires an explicit live flag before a provider evaluation dispatch", async (t) => {
  const { port } = await demo(t, {}, () => assert.fail("Evaluation dispatched a provider request"));
  const script = fileURLToPath(new URL("../dist/evaluate.js", import.meta.url));
  await assert.rejects(promisify(execFile)(process.execPath, [script], {
    env: { ...process.env, RUBY_AI_HUB_PORT: String(port) },
  }), /Pass --live/);
});

test("reports model mismatches and budget blocks separately", async (t) => {
  const { port } = await demo(t, { RUBY_AI_DAILY_ATTEMPT_LIMIT: "1" }, () =>
    Response.json({
      status: "completed", model: "test-version",
      output: [{ content: [{ type: "output_text", text: '{"type":"Other"}' }] }],
    }));
  const script = fileURLToPath(new URL("../dist/evaluate.js", import.meta.url));
  await assert.rejects(promisify(execFile)(process.execPath, [script, "--live"], {
    env: { ...process.env, RUBY_AI_HUB_PORT: String(port) },
  }), (error) => {
    assert.equal(error.code, 1);
    const report = JSON.parse(error.stdout);
    assert.deepEqual(report.counts, { match: 0, mismatch: 1, blocked: 4, failed: 0 });
    assert.equal(report.results[0].providerModel, "test-version");
    assert.ok(report.results.slice(1).every((result) => result.reason === "daily_attempt_limit"));
    return true;
  });
});

test("records one reviewer decision per eligible suggestion and keeps usage unchanged", async (t) => {
  const { request } = await demo(t, { RUBY_AI_ADAPTER: "fixture" },
    () => assert.fail("Fixture review dispatched a provider request"));
  const { requestId } = await (await classifyFixture(request)).json();
  const path = `/v1/demo/requests/${requestId}`;
  const review = (type, route = path, extra = {}) =>
    request(route, { method: "POST", headers: { "X-Ruby-Review-Type": type, ...extra } });

  assert.equal((await review("Other", path, { Authorization: "" })).status, 401);
  assert.equal((await review("Unknown")).status, 400);
  const { requestId: blockedId } = await (await classifyFixture(request, "unknown")).json();
  assert.equal((await review("Other", `/v1/demo/requests/${blockedId}`)).status, 404);
  assert.equal((await request("/v1/demo/pending-reviews", { headers: { Authorization: "" } })).status, 401);
  const pending = await (await request("/v1/demo/pending-reviews")).json();
  assert.equal(pending.total, 1);
  assert.equal(pending.requests[0].requestId, requestId);
  assert.equal(pending.requests[0].fixtureId, "clinic");
  const retries = await Promise.all([review("Other"), review("Other")]);
  for (const response of retries) {
    assert.equal(response.status, 200);
    assert.equal((await response.json()).feedback, "corrected");
  }
  assert.equal((await review("Clinical record")).status, 409);
  assert.deepEqual(await (await request("/v1/demo/pending-reviews")).json(), { total: 0, requests: [] });
  const { entries } = await (await request(path)).json();
  assert.equal(entries.length, 2);
  assert.equal(entries[1].suggestion, "Clinical record");
  assert.equal(entries[1].reviewerType, "Other");
  const usage = await (await request("/v1/demo/usage")).json();
  assert.deepEqual([usage.succeeded, usage.blocked, usage.attempts], [1, 1, 0]);
  assert.deepEqual(usage.feedback, { accepted: 0, corrected: 1 });
  const csv = await request(`/v1/demo/usage.csv?from=${usage.day}&through=${usage.day}&group=model`);
  const rows = (await csv.text()).trim().split("\r\n");
  assert.match(rows[0], /reviewer_accepted,reviewer_corrected$/);
  assert.equal(rows.length, 2);
  assert.match(rows[1], /,0,1$/);
});

test("stops dispatch at the recorded-cost threshold with attempt capacity remaining", async (t) => {
  let calls = 0;
  const { request } = await demo(t, { RUBY_AI_DAILY_COST_STOP_USD: "0.000110" }, () => {
    calls++;
    return Response.json({
      status: "completed",
      usage: { input_tokens: 20, output_tokens: 8, input_tokens_details: { cached_tokens: 10 } },
      output: [{ content: [{ type: "output_text", text: '{"type":"Clinical record"}' }] }],
    });
  });
  assert.equal((await classifyFixture(request)).status, 200);
  const blocked = await classifyFixture(request);
  assert.equal(blocked.status, 429);
  const { requestId, code } = await blocked.json();
  assert.equal(code, "daily_recorded_cost_stop");
  assert.equal(calls, 1);
  const { entries } = await (await request(`/v1/demo/requests/${requestId}`)).json();
  assert.equal(entries[0].reason, code);
  const usage = await (await request("/v1/demo/usage")).json();
  assert.equal(usage.costStopReached, true);
  assert.equal(usage.estimatedCostMicros, 110);
  assert.equal(usage.remaining, 1);
  assert.equal(usage.blocked, 1);
});

import { initializeBidProcessing } from "./bid-processing.mjs";
import { hubSuggestion } from "./hub-suggestion.mjs";
import { caseArchive } from "./case-archive.mjs";
import { conflictReview, readCaseReviews } from "./conflict-review.mjs";
import { prepareCase } from "./evidence.mjs";
import { initializeRegister, readDocumentRegister } from "./intake.mjs";

const get = (id) => document.getElementById(id);
function element(tag, text) {
  const node = document.createElement(tag);
  node.textContent = text;
  return node;
}

function showSource(source) {
  const quote = element("blockquote", source.excerpt);
  quote.lang = source.language;
  const link = element("a", `Open PDF page ${source.page}`);
  link.href = `./case-record.pdf#page=${source.page}`;
  link.target = "_blank";
  link.rel = "noopener";
  get("source").replaceChildren(
    element("h3", source.title),
    element("p", `Recorded ${source.recordedOn} · ${source.language === "fr" ? "French" : "English"}`),
    quote,
    link,
  );
  if (document.querySelector("main").dataset.aiHub === "fixture") {
    get("source").append(hubSuggestion(source.id).panel);
  }
  get("source-title").focus();
}

function citation(source) {
  const button = element("button", `${source.title} · p. ${source.page}`);
  button.type = "button";
  button.className = "source-citation";
  button.addEventListener("click", () => showSource(source));
  return button;
}

function showCase(data) {
  const { fields, timeline } = prepareCase(data);
  get("case-title").textContent = `${data.id} · ${data.title}`;
  for (const field of fields) {
    const item = element("article", "");
    item.append(element("h3", field.label));
    if (field.conflict) {
      const warning = element("p", "Conflicting source values. Reviewer judgment required.");
      warning.className = "conflict";
      item.append(warning);
    }
    const values = element("ul", "");
    for (const candidate of field.candidates) {
      const row = element("li", candidate.value);
      for (const source of candidate.sources) {
        const sourceRow = element("div", "");
        sourceRow.append(citation(source));
        row.append(sourceRow);
      }
      values.append(row);
    }
    item.append(values);
    if (field.conflict) item.append(conflictReview(field, `wsiat-review:${data.id}:${data.revision}:${field.label}`, citation));
    get("facts").append(item);
  }
  for (const source of timeline) {
    const row = element("li", `${source.recordedOn} `);
    row.append(citation(source));
    get("timeline").append(row);
  }
}

function updateReviewQueue() {
  const pending = Array.from(document.querySelectorAll("form[data-conflict-label]"))
    .filter((form) => form.dataset.reviewState !== "Reviewed");
  get("review-queue-status").textContent = pending.length
    ? `Conflicts needing attention: ${pending.length}`
    : "No conflicts need attention.";
  get("review-queue-items").replaceChildren(...pending.map((form) => {
    const row = element("li", "");
    const button = element("button", form.dataset.conflictLabel);
    button.type = "button";
    button.addEventListener("click", () => form.querySelector("select").focus());
    row.append(button, ` · ${form.dataset.reviewState}`);
    return row;
  }));
}

function reviewedFindings(documents) {
  const facts = new Map();
  for (const document of documents) {
    if (document.excludedFromPacket) continue;
    for (const [index, note] of document.notes.entries()) {
      if (!note.finding) continue;
      const { field, value } = note.finding;
      const key = JSON.stringify([field, value]);
      if (!facts.has(key)) facts.set(key, { field, value, sourceIds: [] });
      facts.get(key).sourceIds.push(`${document.id}:${index}`);
    }
  }
  return [...facts.values()].sort((left, right) =>
    left.field.localeCompare(right.field) || left.value.localeCompare(right.value));
}

function enableCaseExport(data) {
  const button = get("export-review");
  const archive = get("export-archive");
  const pdf = get("export-packet");
  const status = get("export-status");
  button.disabled = false;
  archive.disabled = pdf.disabled = false;
  async function download(format) {
    const includePdfs = format !== "json";
    button.disabled = archive.disabled = pdf.disabled = true;
    status.textContent = "Preparing case export…";
    try {
      const documents = await readDocumentRegister(`${data.id}:${data.revision}`, includePdfs);
      const files = [];
      if (includePdfs) {
        const source = await fetch("./case-record.pdf");
        if (!source.ok) throw new Error("Fictional case PDF unavailable");
        files.push({ path: "sources/case-record.pdf", content: await source.blob() });
      }
      const bundle = {
        schemaVersion: 1,
        exportedAt: new Date().toISOString(),
        case: data,
        ...(includePdfs ? { casePdf: "sources/case-record.pdf" } : {}),
        documents: documents.map(({ pdf, ...record }) => {
          if (!pdf) return record;
          const archivePath = `sources/document-${record.id}.pdf`;
          files.push({ path: archivePath, content: pdf });
          return { ...record, archivePath };
        }),
        reviewedFindings: reviewedFindings(documents),
        conflictReviews: readCaseReviews(),
      };
      const json = new Blob([JSON.stringify(bundle, null, 2)], { type: "application/json" });
      let file = json;
      if (format === "tar") file = caseArchive([{ path: "case-review.json", content: json }, ...files]);
      if (format === "pdf") {
        const { reviewPdf } = await import("./review-pdf.mjs");
        file = await reviewPdf(bundle, files);
      }
      const url = URL.createObjectURL(file);
      const link = element("a", "");
      link.href = url;
      link.download = `${data.id}-review.${format}`;
      document.body.append(link);
      link.click();
      link.remove();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
      status.textContent = "Case export prepared.";
    } catch {
      status.textContent = "Could not export the case. Check browser storage and try again.";
    } finally {
      button.disabled = archive.disabled = pdf.disabled = false;
    }
  }
  button.addEventListener("click", () => download("json"));
  archive.addEventListener("click", () => download("tar"));
  pdf.addEventListener("click", () => download("pdf"));
}

function updateCaseOverview() {
  get("overview-documents").textContent = String(get("registered-documents").children.length);
  get("overview-notes").textContent = String(
    get("evidence-summary").querySelectorAll(".registered-evidence-notes > li").length,
  );
  get("overview-conflicts").textContent = String(get("review-queue-items").children.length);
}

try {
  const response = await fetch("./case.json");
  if (!response.ok) throw new Error("Case data unavailable");
  const data = await response.json();
  showCase(data);
  updateReviewQueue();
  const queueObserver = new MutationObserver(updateReviewQueue);
  for (const id of ["facts", "evidence-timeline-reviews"]) {
    queueObserver.observe(get(id), {
      subtree: true, childList: true, attributeFilter: ["data-review-state"],
    });
  }
  const overviewObserver = new MutationObserver(updateCaseOverview);
  for (const id of ["registered-documents", "evidence-summary", "review-queue-items"]) {
    overviewObserver.observe(get(id), { subtree: true, childList: true });
  }
  updateCaseOverview();
  const retainFindings = await initializeRegister(`${data.id}:${data.revision}`);
  if (retainFindings && document.querySelector("main").dataset.aiHub === "fixture") {
    initializeBidProcessing(retainFindings);
  }
  enableCaseExport(data);
} catch {
  get("error").textContent = "The fictional case could not be loaded.";
  get("error").hidden = false;
  get("review-queue-status").textContent = "Could not load conflicts.";
}

const printReview = get("print-review");
let closedReviewHistory = [];
window.addEventListener("beforeprint", () => {
  closedReviewHistory = Array.from(document.querySelectorAll("form details:not([hidden]):not([open])"));
  for (const history of closedReviewHistory) history.open = true;
});
window.addEventListener("afterprint", () => {
  for (const history of closedReviewHistory) history.open = false;
  closedReviewHistory = [];
});
printReview.addEventListener("click", () => window.print());


if (document.querySelector("main").dataset.aiHub === "fixture") {
  get("ai-hub-usage").hidden = false;
  const range = get("ai-usage-export");
  const from = range.elements.from;
  const through = range.elements.through;
  from.value = through.value = new Date().toISOString().slice(0, 10);
  range.addEventListener("input", () => { through.min = from.value; });
  through.min = from.value;
  const capabilityList = get("ai-capability-items");
  const capabilityStatus = get("ai-capability-status");
  capabilityList.closest("details").addEventListener("toggle", async (event) => {
    if (!event.currentTarget.open) return;
    capabilityStatus.textContent = "Loading capabilities…";
    try {
      const response = await fetch("/v1/demo/capabilities");
      if (!response.ok) throw new Error("Capability registry unavailable");
      const { capabilities, settings } = await response.json();
      const governance = get("ai-governance-settings");
      governance.replaceChildren(...Object.entries(settings).flatMap(([label, value]) =>
        [element("dt", label), element("dd", value)]));
      capabilityList.replaceChildren(...capabilities.map((capability) => {
        const row = element("li", "");
        row.append(element("strong", `${capability.product} · ${capability.name}`));
        row.append(element("p", [
          capability.lifecycle, capability.enabled ? "Enabled" : "Paused", capability.technology, capability.model,
          capability.dataScope, capability.policyVersion,
          capability.requiresReview ? "Reviewer confirmation required" : "",
        ].filter(Boolean).join(" · ")));
        return row;
      }));
      capabilityStatus.textContent = "";
    } catch {
      capabilityList.replaceChildren();
      get("ai-governance-settings").replaceChildren();
      capabilityStatus.textContent = "The AI Capability Registry is unavailable.";
    }
  });
  const trace = get("ai-request-trace");
  const traceButton = trace.querySelector("button");
  const traceStatus = get("ai-trace-status");
  const traceResults = get("ai-trace-results");
  const feedbackForm = get("ai-review-feedback");
  const feedbackButton = feedbackForm.querySelector("button");
  let traceSequence = 0;
  function openTrace(requestId, reviewedType) {
    trace.elements.requestId.value = requestId;
    trace.elements.requestId.focus();
    loadTrace(reviewedType);
  }
  document.addEventListener("ai-hub-open-request", (event) => {
    openTrace(event.detail.requestId, event.detail.type);
  });
  feedbackForm.addEventListener("submit", async (event) => {
    event.preventDefault();
    const requestId = feedbackForm.dataset.requestId;
    feedbackButton.disabled = true;
    try {
      const response = await fetch(`/v1/demo/requests/${requestId}`, {
        method: "POST", headers: { "X-Ruby-Review-Type": feedbackForm.elements.reviewerType.value },
      });
      if (!response.ok) throw new Error("Feedback unavailable");
      if (trace.elements.requestId.value === requestId) loadTrace();
      refreshUsage();
      refreshPendingReviews();
    } catch {
      traceStatus.textContent = "Feedback could not be recorded. Look up the request and try again.";
    } finally {
      feedbackButton.disabled = false;
    }
  });
  trace.addEventListener("submit", (event) => {
    event.preventDefault();
    loadTrace();
  });
  async function loadTrace(reviewedType) {
    const sequence = ++traceSequence;
    traceResults.replaceChildren();
    feedbackForm.hidden = true;
    const requestId = trace.elements.requestId.value.trim().toLowerCase();
    if (!/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(requestId)) {
      traceButton.disabled = false;
      traceStatus.textContent = "Enter a valid AI Hub request ID.";
      return;
    }
    traceButton.disabled = true;
    traceStatus.textContent = "Looking up request…";
    try {
      const response = await fetch(`/v1/demo/requests/${requestId}`);
      if (sequence !== traceSequence) return;
      if (response.status === 404) {
        traceStatus.textContent = "Request not found.";
        return;
      }
      if (!response.ok) throw new Error("Request history unavailable");
      const { entries } = await response.json();
      if (sequence !== traceSequence) return;
      const suggestion = entries.find((entry) => entry.outcome === "succeeded" && entry.origin !== "evaluation")?.suggestion;
      if (suggestion && !entries.some((entry) => entry.feedback)) {
        feedbackForm.dataset.requestId = requestId;
        feedbackForm.elements.reviewerType.value = reviewedType ?? suggestion;
        feedbackForm.hidden = false;
      }
      for (const entry of entries) {
        const tokens = entry.usage
          ? `${entry.usage.inputTokens} input / ${entry.usage.outputTokens} output tokens`
          : "";
        traceResults.append(element("li", [
          entry.completedAt ?? entry.startedAt, entry.outcome, entry.capability, entry.adapter,
          entry.origin === "evaluation" ? "Evaluation run" : "",
          entry.suggestion ? `Suggested type ${entry.suggestion}` : "",
          entry.feedback ? `Reviewer ${entry.feedback}: ${entry.reviewerType}` : "",
          entry.model ? `Configured model ${entry.model}` : "", entry.policyVersion, entry.reason, tokens,
          entry.providerResponse?.model ? `Provider model ${entry.providerResponse.model}` : "",
          entry.providerResponse?.id ? `Provider response ${entry.providerResponse.id}` : "",
          entry.providerResponse?.requestId ? `Provider request ${entry.providerResponse.requestId}` : "",
          entry.providerLatencyMs === undefined ? "" : `Provider latency ${entry.providerLatencyMs} ms`,
          entry.providerResponse?.httpStatus ? `Provider HTTP ${entry.providerResponse.httpStatus}` : "",
          entry.usage?.cachedInputTokens === undefined ? "" : `${entry.usage.cachedInputTokens} cached input tokens`,
          entry.estimatedCostMicros === undefined ? "" :
            `Estimated USD ${(entry.estimatedCostMicros / 1_000_000).toFixed(6)}`,
        ].filter(Boolean).join(" · ")));
      }
      traceStatus.textContent = `Request ${requestId}`;
    } catch {
      if (sequence === traceSequence) traceStatus.textContent = "Request history is unavailable.";
    } finally {
      if (sequence === traceSequence) traceButton.disabled = false;
    }
  }
  const pendingPanel = get("ai-pending-reviews");
  const pendingStatus = get("ai-pending-status");
  const pendingItems = get("ai-pending-items");
  let pendingRefresh = 0;
  async function refreshPendingReviews() {
    if (!pendingPanel.open) return;
    const refreshId = ++pendingRefresh;
    try {
      const response = await fetch("/v1/demo/pending-reviews");
      if (!response.ok) throw new Error("Pending reviews unavailable");
      const { total, requests } = await response.json();
      if (refreshId !== pendingRefresh) return;
      pendingItems.replaceChildren(...requests.map((request) => {
        const item = element("li", "");
        const button = element("button", `Review ${request.fixtureId ?? "suggestion"} · ${request.suggestion}`);
        button.type = "button";
        button.addEventListener("click", () => {
          openTrace(request.requestId);
        });
        item.append(button, ` · ${request.completedAt} · ${request.model ?? request.adapter}`);
        return item;
      }));
      pendingStatus.textContent = total
        ? `Showing ${requests.length} of ${total} suggestions awaiting feedback.`
        : "No suggestions awaiting feedback.";
    } catch {
      if (refreshId !== pendingRefresh) return;
      pendingItems.replaceChildren();
      pendingStatus.textContent = "Suggestions awaiting feedback are unavailable.";
    }
  }
  pendingPanel.addEventListener("toggle", refreshPendingReviews);
  document.addEventListener("ai-hub-request-completed", refreshPendingReviews);
  const refresh = get("refresh-ai-usage");
  const status = get("ai-usage-result");
  const warning = get("ai-cap-warning");
  const costWarning = get("ai-cost-warning");
  const feedbackSummary = get("ai-feedback-summary");
  let latestRefresh = 0;
  async function refreshUsage() {
    const refreshId = ++latestRefresh;
    refresh.disabled = true;
    status.textContent = "Loading usage…";
    try {
      const response = await fetch("/v1/demo/usage");
      if (!response.ok) throw new Error("Usage unavailable");
      const usage = await response.json();
      if (refreshId !== latestRefresh) return;
      const tokens = usage.tokenReports
        ? `${usage.inputTokens} input and ${usage.outputTokens} output tokens reported`
        : "No provider token usage reported";
      const cap = usage.limit === null
        ? "Fixture mode"
        : `${usage.attempts} of ${usage.limit} provider attempts used`;
      const cost = usage.costReports
        ? `Estimated USD ${(usage.estimatedCostMicros / 1_000_000).toFixed(6)} across ${usage.costReports} of ${usage.finalizedProviderCalls} completed provider calls`
        : `No provider cost estimates across ${usage.finalizedProviderCalls} completed provider calls`;
      const latency = usage.latencyReports
        ? `Provider latency ${usage.averageProviderLatencyMs} ms average, ${usage.maxProviderLatencyMs} ms maximum across ${usage.latencyReports} calls`
        : "No provider latency recorded";
      status.textContent = `${usage.day} UTC · ${usage.succeeded} succeeded · ${usage.failed} failed · ${usage.blocked} blocked · ${tokens}${usage.cacheReports ? ` · ${usage.cachedInputTokens} cached input tokens across ${usage.cacheReports} reports` : ""} · ${cost} · ${latency} · ${cap}.`;
      warning.textContent = usage.capStatus === "reached"
        ? "Daily provider attempt limit reached. The cap resets at midnight UTC."
        : usage.capStatus === "warning"
          ? `Approaching the daily provider limit. Attempts remaining: ${usage.remaining}.`
          : "";
      warning.hidden = !warning.textContent;
      costWarning.textContent = usage.costStopReached
        ? `New provider calls are stopped for this UTC day (recorded estimate reached USD ${(usage.costStopMicros / 1_000_000).toFixed(6)}).`
        : usage.costWarningReached
        ? `Daily estimated cost warning reached (USD ${(usage.costWarningMicros / 1_000_000).toFixed(6)}).`
        : "";
      costWarning.hidden = !costWarning.textContent;
      feedbackSummary.textContent = `Reviewer feedback recorded today: ${usage.feedback.accepted} accepted · ${usage.feedback.corrected} corrected.`;
    } catch {
      if (refreshId !== latestRefresh) return;
      warning.hidden = true;
      costWarning.hidden = true;
      feedbackSummary.textContent = "";
      status.textContent = "AI Hub usage is unavailable.";
    } finally {
      if (refreshId === latestRefresh) refresh.disabled = false;
    }
  }
  refresh.addEventListener("click", refreshUsage);
  document.addEventListener("ai-hub-request-completed", refreshUsage);
  refreshUsage();
}

import { hubSuggestion } from "./hub-suggestion.mjs";
import { conflictReview } from "./conflict-review.mjs";

const form = document.querySelector("#intake-form");
const status = document.querySelector("#intake-status");
const list = document.querySelector("#registered-documents");
const submit = form.querySelector("button");

function openRegister() {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open("wsiat-document-register", 1);
    request.onupgradeneeded = () => {
      const records = request.result.createObjectStore("documents", {
        keyPath: "id",
        autoIncrement: true,
      });
      records.createIndex("caseRevision", "caseRevision");
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

const documentTypes = ["Needs review", "Incident report", "Clinical record", "Correspondence", "Other"];

const typeFilter = document.querySelector("#document-type-filter");
const documentCount = document.querySelector("#document-count");
for (const type of documentTypes) typeFilter.add(new Option(type, type));

function filterDocuments() {
  let visible = 0;
  for (const entry of list.children) {
    entry.hidden = Boolean(typeFilter.value) && entry.dataset.type !== typeFilter.value;
    if (!entry.hidden) visible++;
  }
  documentCount.textContent = visible
    ? `Showing ${visible} of ${list.children.length} registered documents.`
    : list.children.length ? "No documents match this type." : "No documents registered.";
}

typeFilter.addEventListener("change", filterDocuments);

const classificationRules = [
  ["Incident report", /\b(?:incident report|accident report|rapport d incident|rapport d accident)\b/],
  ["Clinical record", /\b(?:clinical note|medical report|consultation note|note de consultation|rapport medical)\b/],
  ["Correspondence", /\b(?:correspondence|correspondance|letter|lettre)\b/],
];

function suggestDocumentType(record) {
  const metadata = [record.title, record.pdf.name].map((value) => value
    .toLowerCase().normalize("NFD").replace(/\p{M}/gu, "")
    .replace(/[^a-z0-9]+/g, " "));
  const matches = classificationRules.filter(([, pattern]) =>
    metadata.some((value) => pattern.test(value)));
  return matches.length === 1 ? matches[0][0] : undefined;
}

const datedEvidence = new Map();

function timelineCitation(event) {
  const citation = document.createElement("a");
    citation.textContent = `${event.title} · PDF page ${event.page}`;
    citation.href = `${event.pdfUrl}#page=${event.page}`;
    citation.target = "_blank";
    citation.rel = "noopener";
  return citation;
}

function showEvidenceTimeline(record, pdfUrl, notes) {
  datedEvidence.set(record.id, notes.map((note, index) => ({
    ...note, id: `${record.id}:${index}`, title: record.title, pdfUrl,
    eventKey: note.eventName?.normalize("NFC").toLowerCase().replace(/\s+/g, " "),
  })).filter((note) => note.eventDate));
  const events = Array.from(datedEvidence.values()).flat()
    .sort((first, second) => first.eventDate.localeCompare(second.eventDate));
  const eventDates = new Map();
  for (const event of events) {
    if (!event.eventKey) continue;
    if (!eventDates.has(event.eventKey)) eventDates.set(event.eventKey, new Map());
    const dates = eventDates.get(event.eventKey);
    if (!dates.has(event.eventDate)) dates.set(event.eventDate, []);
    dates.get(event.eventDate).push(event);
  }
  const timeline = document.querySelector("#evidence-timeline");
  timeline.replaceChildren();
  for (const event of events) {
    const item = document.createElement("li");
    const date = document.createElement("time");
    date.dateTime = date.textContent = event.eventDate;
    const excerpt = document.createElement("blockquote");
    excerpt.textContent = event.excerpt;
    item.append(date, " · ");
    if (event.eventName) item.append(event.eventName, " · ");
    item.append(timelineCitation(event));
    if (eventDates.get(event.eventKey)?.size > 1) {
      const conflict = document.createElement("p");
      conflict.className = "conflict";
      conflict.textContent = "Conflicting dates for this event. Review the cited evidence.";
      item.append(conflict);
    }
    item.append(excerpt);
    timeline.append(item);
  }
  document.querySelector("#evidence-timeline-empty").hidden = events.length > 0;
  const reviews = document.querySelector("#evidence-timeline-reviews");
  reviews.replaceChildren();
  for (const [eventKey, dates] of eventDates) {
    if (dates.size < 2) continue;
    const candidates = Array.from(dates, ([value, sources]) => ({ value, sources }));
    const label = candidates[0].sources[0].eventName;
    const key = `wsiat-timeline-review:${record.caseRevision}:${eventKey}`;
    const evidenceVersion = JSON.stringify(candidates.flatMap(({ value, sources }) =>
      sources.map((source) => [source.id, value])).sort());
    reviews.append(conflictReview({ label, candidates }, key, timelineCitation, evidenceVersion));
  }
}

const updateStoredNotes = new Map();

function evidenceNotes(database, record, pdfUrl) {
  const panel = document.querySelector("#document-evidence-template").content.cloneNode(true);
  const form = panel.querySelector("form");
  const notes = panel.querySelector("ol");
  const result = form.querySelector("[role=status]");
  const button = form.querySelector("button");

  const summary = document.querySelector("#evidence-summary");
  const empty = document.querySelector("#evidence-summary-empty");
  const source = document.createElement("article");
  const heading = document.createElement("h3");
  const sourceDetails = document.createElement("p");
  const summaryNotes = document.createElement("ol");
  summaryNotes.className = "registered-evidence-notes";
  heading.textContent = record.title;
  sourceDetails.textContent = [record.source, record.date].filter(Boolean).join(" · ");
  source.append(heading, sourceDetails, summaryNotes);

  function showNotes(saved) {
    notes.replaceChildren();
    for (const note of saved) {
      const entry = document.createElement("li");
      const citation = document.createElement("a");
      citation.textContent = `PDF page ${note.page}`;
      citation.href = `${pdfUrl}#page=${note.page}`;
      citation.target = "_blank";
      citation.rel = "noopener";
      const excerpt = document.createElement("blockquote");
      excerpt.textContent = note.excerpt;
      entry.append(citation, excerpt);
      notes.append(entry);
    }
    summaryNotes.replaceChildren(...Array.from(notes.children, (entry) => entry.cloneNode(true)));
    if (saved.length && !source.isConnected) summary.append(source);
    empty.hidden = summary.childElementCount > 0;
    showEvidenceTimeline(record, pdfUrl, saved);
  }

  updateStoredNotes.set(record.id, showNotes);
  showNotes(record.notes ?? []);
  form.addEventListener("submit", (event) => {
    event.preventDefault();
    const fields = new FormData(form);
    const page = Number(fields.get("page"));
    const excerpt = fields.get("excerpt").trim();
    const eventDate = fields.get("eventDate");
    const eventName = fields.get("eventName").trim();
    if (!Number.isSafeInteger(page) || page < 1 || !excerpt) {
      result.textContent = "Enter a positive PDF page number and an excerpt.";
      return;
    }

    const transaction = database.transaction("documents", "readwrite");
    const documents = transaction.objectStore("documents");
    const request = documents.get(record.id);
    let saved;
    button.disabled = true;
    result.textContent = "Saving evidence note…";
    request.onsuccess = () => {
      if (!request.result) {
        transaction.abort();
        return;
      }
      saved = [...(request.result.notes ?? []), { page, excerpt, eventDate, eventName }];
      documents.put({ ...request.result, notes: saved });
    };
    transaction.oncomplete = () => {
      showNotes(saved);
      form.reset();
      button.disabled = false;
      result.textContent = "Evidence note saved.";
    };
    transaction.onabort = () => {
      button.disabled = false;
      result.textContent = "Could not save the evidence note. Try again.";
    };
  });
  return panel;
}

const fixtureIdsByFingerprint = new Map();
const fixtureReviewRequests = [];

function initializeBatchSuggestions() {
  const batch = document.querySelector("#ai-batch-suggestions");
  const status = document.querySelector("#ai-batch-status");
  batch.disabled = false;
  batch.addEventListener("click", async () => {
    const pending = fixtureReviewRequests.filter(({ eligible }) => eligible());
    if (!pending.length) {
      status.textContent = "No registered samples need a suggestion.";
      return;
    }
    batch.disabled = true;
    const counts = { suggested: 0, failed: 0, skipped: 0, blocked: 0 };
    try {
      for (const [index, sample] of pending.entries()) {
        status.textContent = `Requesting suggestion ${index + 1} of ${pending.length}…`;
        const outcome = sample.eligible() ? await sample.requestSuggestion(false) : "skipped";
        counts[outcome]++;
        if (outcome === "blocked") break;
      }
      const remaining = pending.length - Object.values(counts).reduce((sum, count) => sum + count, 0);
      status.textContent = `${counts.suggested} suggested · ${counts.failed} failed · ${counts.skipped} skipped · ${counts.blocked} blocked · ${remaining} not attempted.`;
    } finally {
      batch.disabled = false;
    }
  });
}

async function loadHubFixtures(addFixture) {
  if (document.querySelector("main").dataset.aiHub !== "fixture") return;
  const catalog = document.querySelector("#ai-registration-fixture");
  const items = document.querySelector("#ai-fixture-list");
  const feedback = document.querySelector("#ai-fixture-status");
  const addAll = document.querySelector("#ai-add-all-fixtures");
  const buttons = [];

  async function registerFixture(fixture) {
    try {
      const file = await fetch(`./${fixture.file}`);
      if (!file.ok) throw new Error("Fictional PDF unavailable");
      const pdf = new File([await file.blob()], fixture.file, { type: "application/pdf" });
      return await addFixture(pdf, fixture.title, fixture.fingerprint);
    } catch {
      return { message: "Could not add the fictional PDF. Try again." };
    }
  }
  catalog.hidden = false;
  try {
    const response = await fetch("/v1/demo/fixtures");
    if (!response.ok) throw new Error("Fixture list unavailable");
    const { fixtures } = await response.json();
    for (const fixture of fixtures) {
      fixtureIdsByFingerprint.set(fixture.fingerprint, fixture.id);
      const row = document.createElement("li");
      const link = document.createElement("a");
      link.href = `./${fixture.file}`;
      link.download = fixture.file;
      link.textContent = fixture.title;
      const add = document.createElement("button");
      add.type = "button";
      add.textContent = `Add ${fixture.title} to register`;
      buttons.push(add);
      add.addEventListener("click", async () => {
        addAll.disabled = add.disabled = true;
        feedback.textContent = "Loading fictional PDF…";
        feedback.textContent = (await registerFixture(fixture)).message;
        add.disabled = false;
        addAll.disabled = buttons.some((button) => button.disabled);
      });
      row.append(link, " ", add);
      items.append(row);
    }
    initializeBatchSuggestions();
    addAll.disabled = !fixtures.length;
    addAll.addEventListener("click", async () => {
      addAll.disabled = true;
      for (const button of buttons) button.disabled = true;
      let added = 0;
      let duplicate = 0;
      const failed = [];
      for (const fixture of fixtures) {
        feedback.textContent = `Adding ${fixture.title}…`;
        const result = await registerFixture(fixture);
        if (result.saved) added++;
        else if (result.duplicate) duplicate++;
        else failed.push(fixture.title);
      }
      const detail = failed.length ? ` Could not add: ${failed.join(", ")}.` : "";
      feedback.textContent = `${added} added · ${duplicate} already registered · ${failed.length} failed.${detail}`;
      for (const button of buttons) button.disabled = false;
      addAll.disabled = false;
    });
  } catch {
    feedback.textContent = "The fictional PDF downloads are unavailable.";
  }
}

function renderDocument(database, record) {
  const entry = document.createElement("li");
  entry.dataset.type = record.type ?? documentTypes[0];
  const link = document.createElement("a");
  link.href = URL.createObjectURL(record.pdf);
  link.target = "_blank";
  link.rel = "noopener";
  link.textContent = record.title;
  const details = [record.source, record.date, record.pdf.name].filter(Boolean);
  entry.append(link, document.createTextNode(" · " + details.join(" · ")));
  const form = document.createElement("form");
  const label = document.createElement("label");
  const select = document.createElement("select");
  const button = document.createElement("button");
  label.textContent = `Document type for ${record.title}`;
  for (const type of documentTypes) select.add(new Option(type, type));
  select.value = record.type ?? documentTypes[0];
  button.textContent = "Save document type";
  const exclusion = document.createElement("input");
  exclusion.type = "checkbox";
  exclusion.checked = record.excludedFromPacket === true;
  const exclusionLabel = document.createElement("label");
  exclusionLabel.append(exclusion, " Exclude from consolidated PDF");
  const result = document.createElement("p");
  result.setAttribute("role", "status");
  let suggestionHint;
  let hubChoice = record.pendingHubSuggestion;
  const savedRequest = document.createElement("p");
  const fixtureId = fixtureIdsByFingerprint.get(record.fingerprint);
  function showRequest(requestId, type, suggestedType) {
    savedRequest.hidden = !requestId;
    savedRequest.textContent = requestId ? `Saved with AI Hub request ${requestId}.` : "";
    if (requestId && suggestedType && suggestedType !== type) {
      savedRequest.append(` Suggested type: ${suggestedType}.`);
    }
    if (requestId && fixtureId) {
      const open = document.createElement("button");
      open.type = "button";
      open.textContent = "Open saved Hub request";
      open.addEventListener("click", () => {
        document.dispatchEvent(new CustomEvent("ai-hub-open-request", { detail: { requestId, type } }));
      });
      savedRequest.append(" ", open);
    }
  }
  showRequest(record.classificationRequestId, record.type, record.classificationSuggestedType);
  if (fixtureId) {
    const draftStatus = document.createElement("p");
    draftStatus.setAttribute("role", "status");
    function showDraft() {
      draftStatus.hidden = !hubChoice;
      draftStatus.textContent = hubChoice
        ? `Draft AI Hub suggestion: ${hubChoice.suggestion}. Saved type: ${entry.dataset.type}.` : "";
    }
    showDraft();
    if (hubChoice) select.value = hubChoice.suggestion;
    const hub = hubSuggestion(fixtureId, async (suggestion, requestId, focus) => {
      if (!documentTypes.includes(suggestion) || select.disabled) return false;
      const previous = select.value;
      const savedType = entry.dataset.type;
      const pendingHubSuggestion = { suggestion, requestId };
      const stored = await new Promise((resolve, reject) => {
        const transaction = database.transaction("documents", "readwrite");
        const documents = transaction.objectStore("documents");
        const request = documents.get(record.id);
        let updated = false;
        request.onsuccess = () => {
          const latest = request.result;
          if (!latest || (latest.type ?? documentTypes[0]) !== savedType) return;
          documents.put({ ...latest, pendingHubSuggestion });
          updated = true;
        };
        transaction.oncomplete = () => resolve(updated);
        transaction.onabort = () => reject(transaction.error);
      });
      if (!stored || select.disabled) return false;
      hubChoice = pendingHubSuggestion;
      showDraft();
      if (select.value === previous && (focus || previous === documentTypes[0])) {
        select.value = suggestion;
        if (focus) select.focus();
      }
      return true;
    });
    entry.append(draftStatus);
    form.addEventListener("classification-saved", showDraft);
    entry.append(hub.panel);
    fixtureReviewRequests.push({
      eligible: () => entry.dataset.type === documentTypes[0] && select.value === documentTypes[0] && !hubChoice && !select.disabled,
      requestSuggestion: hub.requestSuggestion,
    });
  }
  form.addEventListener("submit", (event) => {
    event.preventDefault();
    const type = select.value;
    const reviewedSuggestion = hubChoice;
    const excludedFromPacket = exclusion.checked;
    let classificationRequestId;
    let classificationSuggestedType;
    const transaction = database.transaction("documents", "readwrite");
    const documents = transaction.objectStore("documents");
    const request = documents.get(record.id);
    select.disabled = button.disabled = exclusion.disabled = true;
    result.textContent = "Saving…";
    request.onsuccess = () => {
      if (!request.result) {
        transaction.abort();
        return;
      }
      if (reviewedSuggestion && type !== documentTypes[0]) {
        classificationRequestId = reviewedSuggestion.requestId;
        classificationSuggestedType = reviewedSuggestion.suggestion;
      } else if (request.result.type === type) {
        classificationRequestId = request.result.classificationRequestId;
        classificationSuggestedType = request.result.classificationSuggestedType;
      }
      documents.put({ ...request.result, type, excludedFromPacket, classificationRequestId, classificationSuggestedType,
        pendingHubSuggestion: undefined });
    };
    transaction.oncomplete = () => {
      select.disabled = button.disabled = exclusion.disabled = false;
      result.textContent = `Saved as ${type}.${excludedFromPacket ? " Excluded from the consolidated PDF." : ""}`;
      entry.dataset.type = type;
      hubChoice = undefined;
      form.dispatchEvent(new Event("classification-saved"));
      showRequest(classificationRequestId, type, classificationSuggestedType);
      if (suggestionHint) suggestionHint.hidden = type !== documentTypes[0];
      filterDocuments();
      if (entry.hidden) {
        status.textContent = `Saved “${record.title}” as ${type}.`;
        typeFilter.focus();
      }
    };
    transaction.onabort = () => {
      select.disabled = button.disabled = exclusion.disabled = false;
      result.textContent = "Could not save the document type. Try again.";
    };
  });
  label.append(select);
  form.append(label, exclusionLabel, button, result);
  const suggestion = suggestDocumentType(record);
  if (suggestion) {
    const hint = document.createElement("p");
    suggestionHint = hint;
    hint.hidden = entry.dataset.type !== documentTypes[0];
    hint.textContent = `Suggested type from title or filename: ${suggestion}.`;
    const useSuggestion = document.createElement("button");
    useSuggestion.type = "button";
    useSuggestion.textContent = "Use suggested type";
    useSuggestion.addEventListener("click", () => {
      if (select.disabled) return;
      select.value = suggestion;
      select.focus();
    });
    hint.append(" ", useSuggestion);
    entry.append(hint);

  }
  entry.append(form, savedRequest, evidenceNotes(database, record, link.href));
  list.append(entry);
}

async function pdfFingerprint(pdf) {
  const digest = await crypto.subtle.digest("SHA-256", await pdf.arrayBuffer());
  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, "0")).join("");
}

function registerDocument(database, record, legacyMatch) {
  return new Promise((resolve, reject) => {
    const transaction = database.transaction("documents", "readwrite");
    const documents = transaction.objectStore("documents");
    const request = documents.index("caseRevision").getAll(record.caseRevision);
    let duplicate;
    let addedNotes = 0;
    request.onsuccess = () => {
      duplicate = request.result.find((existing) => existing.fingerprint === record.fingerprint)
        ?? legacyMatch;
      if (duplicate && record.notes?.length) {
        const latest = request.result.find((item) => item.id === duplicate.id);
        const notes = [...(latest.notes ?? [])];
        for (const note of record.notes) {
          if (notes.some((item) => item.page === note.page && item.excerpt === note.excerpt
              && item.eventDate === note.eventDate && item.eventName === note.eventName)) continue;
          notes.push(note);
          addedNotes++;
        }
        duplicate = { ...latest, notes };
        if (addedNotes) documents.put(duplicate);
      } else if (!duplicate) {
        const add = documents.add(record);
        add.onsuccess = () => { record.id = add.result; };
      }
    };
    transaction.oncomplete = () => resolve({ duplicate, addedNotes });
    transaction.onabort = () => reject(transaction.error);
  });
}

export async function readDocumentRegister(caseRevision, includePdfs = false) {
  const database = await openRegister();
  try {
    return await new Promise((resolve, reject) => {
      const request = database.transaction("documents")
        .objectStore("documents").index("caseRevision").getAll(caseRevision);
      request.onerror = () => reject(request.error);
      request.onsuccess = () => resolve(request.result.map((record) => ({
        id: record.id,
        title: record.title,
        source: record.source,
        date: record.date,
        filename: record.pdf.name,
        fingerprint: record.fingerprint,
        type: record.type ?? documentTypes[0],
        excludedFromPacket: record.excludedFromPacket === true,
        classificationRequestId: record.classificationRequestId,
        classificationSuggestedType: record.classificationSuggestedType,
        notes: record.notes ?? [],
        ...(includePdfs ? { pdf: record.pdf } : {}),
      })));
    });
  } finally {
    database.close();
  }
}

export async function initializeRegister(caseRevision) {
  submit.disabled = true;
  try {
    const database = await openRegister();
    const existingRecords = await new Promise((resolve, reject) => {
      const request = database.transaction("documents")
        .objectStore("documents").index("caseRevision").getAll(caseRevision);
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });

    async function savePdf(pdf, title, source, date, expectedFingerprint, notes) {
      if (!title || !source) return { message: "Enter a document title and source." };
      if (pdf.size > 20 * 1024 * 1024) return { message: "Choose a PDF no larger than 20 MB." };
      if (await pdf.slice(0, 5).text() !== "%PDF-") return { message: "Choose a valid PDF file." };
      const fingerprint = await pdfFingerprint(pdf);
      if (expectedFingerprint && expectedFingerprint !== fingerprint) {
        return { message: "The fictional PDF changed. Reload the demo and try again." };
      }
      const record = { caseRevision, pdf, title, source, date, fingerprint, ...(notes ? { notes } : {}) };
      let legacyMatch;
      for (const existing of existingRecords) {
        if (!existing.fingerprint && existing.pdf.size === pdf.size
            && await pdfFingerprint(existing.pdf) === fingerprint) {
          legacyMatch = existing;
          break;
        }
      }
      const { duplicate, addedNotes } = await registerDocument(database, record, legacyMatch);
      if (duplicate && notes?.length) {
        const refresh = updateStoredNotes.get(duplicate.id);
        if (refresh) refresh(duplicate.notes ?? []);
        else renderDocument(database, duplicate);
        return { saved: true, message: addedNotes
          ? `Added ${addedNotes} reviewed findings to the registered source.`
          : "These findings are already in the case evidence." };
      }
      if (duplicate) return { duplicate: true, message: `This PDF is already registered as “${duplicate.title}”.` };
      renderDocument(database, record);
      filterDocuments();
      const message = typeFilter.value && typeFilter.value !== documentTypes[0]
        ? "Document registered under Needs review."
        : "Document registered.";
      return { message, saved: true };
    }

    await loadHubFixtures((pdf, title, fingerprint) =>
      savePdf(pdf, title, "Fictional WSIAT sample", "", fingerprint));
    existingRecords.forEach((record) => renderDocument(database, record));
    filterDocuments();
    submit.disabled = false;

    form.addEventListener("submit", async (event) => {
      event.preventDefault();
      submit.disabled = true;
      status.textContent = "Checking PDF…";
      try {
        const fields = new FormData(form);
        const result = await savePdf(fields.get("pdf"), fields.get("title").trim(),
          fields.get("source").trim(), fields.get("date"));
        if (result.saved) form.reset();
        status.textContent = result.message;
      } catch {
        status.textContent = "Could not register the PDF. Check browser storage and try again.";
      } finally {
        submit.disabled = false;
      }
    });

    return async (source, selected) => {
      const original = await fetch(`./${source.file}`);
      if (!original.ok) throw new Error("Original PDF unavailable");
      const pdf = new File([await original.blob()], source.file, { type: "application/pdf" });
      const notes = selected.map(({ field, value, excerpt }) => ({
        page: source.page,
        finding: { field, value },
        excerpt: `${field}: ${value}. Source excerpt: ${excerpt}`,
        eventName: field.endsWith("date") ? field : "",
        eventDate: field.endsWith("date") ? value : "",
      }));
      return savePdf(pdf, source.title, "Reviewed synthetic source", source.recordedOn ?? "",
        source.fingerprint, notes);
    };
  } catch {
    status.textContent = "Could not load the document register in this browser.";
  }
}

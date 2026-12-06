function node(tag, text) {
  const element = document.createElement(tag);
  if (text !== undefined) element.textContent = text;
  return element;
}

function sourceLink(source) {
  const link = node("a", `${source.title} · PDF page ${source.page}`);
  link.href = `./${source.file}#page=${source.page}`;
  link.target = "_blank";
  link.rel = "noopener";
  return link;
}

function renderProcessing(result, documents, retainFindings) {
  const summary = node("section");
  summary.append(node("h3", "Global factual summary draft"));
  const findings = new Map();
  for (const document of documents) {
    for (const fact of document.facts) {
      if (!findings.has(fact.field)) findings.set(fact.field, new Map());
      const values = findings.get(fact.field);
      if (!values.has(fact.value)) values.set(fact.value, []);
      values.get(fact.value).push(document);
    }
  }

  const timeline = node("ol");
  timeline.className = "bid-timeline";
  const events = [];
  for (const [field, values] of findings) {
    const conflict = values.size > 1;
    if (conflict) {
      const notice = node("p", `${field} differs across sources. Reviewer decision required.`);
      notice.className = "conflict";
      summary.append(notice);
    }
    for (const [value, sources] of values) {
      const row = node("p", `${field}: ${value}. `);
      for (const source of sources) row.append(sourceLink(source), " ");
      summary.append(row);
      if (field.endsWith("date")) events.push({ field, value, sources, conflict });
    }
  }
  if (!findings.size) summary.append(node("p", "No supported facts were identified."));
  for (const event of events.sort((left, right) => left.value.localeCompare(right.value))) {
    const item = node("li");
    item.append(node("strong", `${event.value} · ${event.field}`), event.conflict ? " · Conflicting date " : " ");
    for (const source of event.sources) item.append(sourceLink(source), " ");
    timeline.append(item);
  }
  if (events.length) summary.append(node("h3", "Medical events"), timeline);

  const individual = node("section");
  individual.append(node("h3", "Individual record summary drafts"));
  for (const source of documents) {
    const card = node("article");
    card.append(node("h4", source.title), sourceLink(source),
      node("p", [source.method, source.status].filter(Boolean).join(" · ")));
    for (const sentence of source.summary) card.append(node("p", sentence));
    if (source.text) {
      const details = node("details");
      details.append(node("summary", "View extracted source text"), node("p", source.text));
      card.append(details);
    }
    if (source.facts.length) {
      const review = node("form");
      const decisions = node("fieldset");
      decisions.append(node("legend", "Validate against the source"));
      const inputs = source.facts.map((fact) => {
        const choice = node("input");
        choice.type = "checkbox";
        const label = node("label");
        label.append(choice, ` ${fact.field}: ${fact.value}`);
        const row = node("p");
        row.append(label, node("small", ` — ${fact.excerpt}`));
        decisions.append(row);
        return choice;
      });
      const add = node("button", "Add checked findings to case");
      add.type = "submit";
      const result = node("p");
      result.setAttribute("role", "status");
      review.append(decisions, add, result);
      review.addEventListener("submit", async (event) => {
        event.preventDefault();
        const selected = source.facts.filter((_, index) => inputs[index].checked);
        if (!selected.length) {
          result.textContent = "Check the findings you reviewed before adding them.";
          return;
        }
        add.disabled = decisions.disabled = true;
        try {
          const response = await retainFindings(source, selected);
          result.textContent = response.message;
          if (response.saved) review.reset();
        } catch {
          result.textContent = "Could not add findings. The processing results are still available.";
        } finally {
          add.disabled = decisions.disabled = false;
        }
      });
      card.append(review);
    }
    individual.append(card);
  }
  result.replaceChildren(summary, individual);
}

export function initializeBidProcessing(retainFindings) {
  const panel = document.querySelector("#bid-processing");
  const button = document.querySelector("#run-bid-processing");
  const status = document.querySelector("#bid-processing-status");
  const result = document.querySelector("#bid-processing-result");
  panel.hidden = false;
  button.addEventListener("click", async () => {
    button.disabled = true;
    status.textContent = "Reading PDF pages and running OCR on the scan…";
    result.replaceChildren();
    try {
      const response = await fetch("/v1/demo/process-case", {
        method: "POST", headers: { "X-Ruby-Demo-Case": "DEMO-WSIAT-001" },
      });
      if (!response.ok) throw new Error("Processing unavailable");
      const { documents } = await response.json();
      renderProcessing(result, documents, retainFindings);
      const failures = documents.filter((item) => item.status === "Processing failed").length;
      status.textContent = `${documents.length - failures} of ${documents.length} sources processed. ${failures} failed. Draft findings require review.`;
    } catch {
      status.textContent = "Case processing is unavailable. Check that Python, Poppler, and Tesseract are installed.";
    } finally {
      button.disabled = false;
    }
  });
}

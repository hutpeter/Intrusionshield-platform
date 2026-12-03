function element(tag, text) {
  const node = document.createElement(tag);
  node.textContent = text;
  return node;
}

const reviewReaders = new WeakMap();

export function readCaseReviews() {
  return Array.from(document.querySelectorAll("form[data-conflict-label]"), (form) =>
    reviewReaders.get(form)());
}

export function conflictReview(field, storageKey, citation, evidenceVersion) {
  const form = element("form", "");
  form.dataset.conflictLabel = field.label;
  const label = element("label", `Review ${field.label.toLowerCase()}`);
  const selection = element("select", "");
  const choices = [null];
  selection.append(element("option", "Leave unresolved"));
  for (const candidate of field.candidates) {
    for (const source of candidate.sources) {
      const option = element("option", `${candidate.value} · ${source.title} · p. ${source.page}`);
      option.value = String(choices.length);
      choices.push({ value: candidate.value, source });
      selection.append(option);
    }
  }
  selection.options[0].value = "0";
  label.append(selection);
  const reasonLabel = element("label", "Review rationale (optional)");
  const reasonInput = element("textarea", "");
  reasonInput.maxLength = 1200;
  reasonInput.rows = 2;
  reasonLabel.append(reasonInput);
  const save = element("button", "Record review");
  save.type = "submit";
  const status = element("p", "No review recorded.");
  status.setAttribute("role", "status");
  const reason = element("p", "");
  const evidence = element("div", "");
  const error = element("p", "");
  error.setAttribute("role", "alert");
  const history = element("details", "");
  const entries = element("ol", "");
  history.append(element("summary", "Local review history"), entries);
  form.append(label, reasonLabel, save, status, reason, evidence, error, history);

  function readReviews() {
    const records = JSON.parse(localStorage.getItem(storageKey) ?? "[]");
    if (!Array.isArray(records)) throw new Error("Invalid review history");
    for (const record of records) {
      if (Number.isNaN(Date.parse(record?.at)) ||
          !(record.choice === null || choices.some((choice) =>
            choice && choice.value === record.choice?.value && choice.source.id === record.choice?.sourceId))) {
        throw new Error("Invalid review record");
      }
    }
    return records;
  }

  reviewReaders.set(form, () => ({
    label: field.label,
    kind: evidenceVersion === undefined ? "extracted fact" : "timeline event",
    state: form.dataset.reviewState,
    candidates: field.candidates.map(({ value, sources }) => ({
      value,
      sources: sources.map(({ id, title, page }) => ({ id, title, page })),
    })),
    history: readReviews().map(({ at, choice, rationale }) => ({ at, choice, rationale })),
  }));

  function render(records) {
    const latest = records.at(-1);
    const index = latest?.choice
      ? choices.findIndex((choice) =>
        choice?.value === latest.choice.value && choice?.source.id === latest.choice.sourceId)
      : 0;
    const choice = choices[index];
    const needsReview = latest && evidenceVersion !== undefined && latest.evidenceVersion !== evidenceVersion;
    form.dataset.reviewState = needsReview ? "New evidence"
      : !latest ? "Awaiting review"
        : choice ? "Reviewed" : "Unresolved";
    selection.value = needsReview ? "0" : String(index);
    status.textContent = !latest ? "No review recorded."
      : choice ? `Reviewer selected ${choice.value}.`
        : "Reviewer left this conflict unresolved.";
    if (needsReview) {
      status.textContent += " Review required for the current evidence.";
    }
    reason.textContent = latest?.rationale ?? "";
    reason.hidden = !reason.textContent;
    evidence.replaceChildren(...(choice ? [citation(choice.source)] : []));
    history.hidden = !records.length;
    entries.replaceChildren(...records.toReversed().map(({ at, choice: recorded, rationale }) => {
      const row = element("li", `${new Date(at).toLocaleString()} · ${recorded?.value ?? "Unresolved"}`);
      const source = recorded && choices.find((item) =>
        item?.value === recorded.value && item?.source.id === recorded.sourceId)?.source;
      if (source) row.append(" ", citation(source));
      if (rationale) row.append(element("p", rationale));
      return row;
    }));
  }

  try {
    render(readReviews());
  } catch {
    history.hidden = true;
    form.dataset.reviewState = "History unavailable";
    error.textContent = "Local review history could not be read.";
  }

  form.addEventListener("submit", (event) => {
    event.preventDefault();
    const choice = choices[Number(selection.value)];
    try {
      const records = readReviews();
      const entry = {
        at: new Date().toISOString(),
        evidenceVersion,
        rationale: reasonInput.value.trim(),
        choice: choice ? { value: choice.value, sourceId: choice.source.id } : null,
      };
      localStorage.setItem(storageKey, JSON.stringify([...records, entry]));
      error.textContent = "";
      reasonInput.value = "";
      render([...records, entry]);
    } catch {
      error.textContent = "Could not save this review in browser storage.";
    }
  });
  return form;
}

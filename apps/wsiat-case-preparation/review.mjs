import { prepareCase } from "./evidence.mjs";
import { initializeRegister } from "./intake.mjs";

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
  get("source-title").focus();
}

function citation(source) {
  const button = element("button", `${source.title} · p. ${source.page}`);
  button.type = "button";
  button.addEventListener("click", () => showSource(source));
  return button;
}

function conflictReview(field, storageKey) {
  const form = element("form", "");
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
  const save = element("button", "Record review");
  save.type = "submit";
  const status = element("p", "No review recorded.");
  status.setAttribute("role", "status");
  const evidence = element("div", "");
  const error = element("p", "");
  error.setAttribute("role", "alert");
  const history = element("details", "");
  const entries = element("ol", "");
  history.append(element("summary", "Local review history"), entries);
  form.append(label, save, status, evidence, error, history);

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

  function render(records) {
    const latest = records.at(-1);
    const index = latest?.choice
      ? choices.findIndex((choice) =>
        choice?.value === latest.choice.value && choice?.source.id === latest.choice.sourceId)
      : 0;
    const choice = choices[index];
    selection.value = String(index);
    status.textContent = !latest ? "No review recorded."
      : choice ? `Reviewer selected ${choice.value}.`
        : "Reviewer left this conflict unresolved.";
    evidence.replaceChildren(...(choice ? [citation(choice.source)] : []));
    history.hidden = !records.length;
    entries.replaceChildren(...records.toReversed().map(({ at, choice: recorded }) => {
      const row = element("li", `${new Date(at).toLocaleString()} · ${recorded?.value ?? "Unresolved"}`);
      const source = recorded && choices.find((item) =>
        item?.value === recorded.value && item?.source.id === recorded.sourceId)?.source;
      if (source) row.append(" ", citation(source));
      return row;
    }));
  }

  try {
    render(readReviews());
  } catch {
    history.hidden = true;
    error.textContent = "Local review history could not be read.";
  }

  form.addEventListener("submit", (event) => {
    event.preventDefault();
    const choice = choices[Number(selection.value)];
    try {
      const records = readReviews();
      const entry = {
        at: new Date().toISOString(),
        choice: choice ? { value: choice.value, sourceId: choice.source.id } : null,
      };
      localStorage.setItem(storageKey, JSON.stringify([...records, entry]));
      error.textContent = "";
      render([...records, entry]);
    } catch {
      error.textContent = "Could not save this review in browser storage.";
    }
  });
  return form;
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
    if (field.conflict) item.append(conflictReview(field, `wsiat-review:${data.id}:${data.revision}:${field.label}`));
    get("facts").append(item);
  }
  for (const source of timeline) {
    const row = element("li", `${source.recordedOn} `);
    row.append(citation(source));
    get("timeline").append(row);
  }
}

try {
  const response = await fetch("./case.json");
  if (!response.ok) throw new Error("Case data unavailable");
  const data = await response.json();
  showCase(data);
  initializeRegister(`${data.id}:${data.revision}`);
} catch {
  get("error").textContent = "The fictional case could not be loaded.";
  get("error").hidden = false;
}

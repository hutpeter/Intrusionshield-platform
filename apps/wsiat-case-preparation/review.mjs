import { prepareCase } from "./evidence.mjs";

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

function conflictReview(field) {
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
  form.append(label, save, status, evidence);
  form.addEventListener("submit", (event) => {
    event.preventDefault();
    const choice = choices[Number(selection.value)];
    status.textContent = choice
      ? `Reviewer selected ${choice.value}.`
      : "Reviewer left this conflict unresolved.";
    evidence.replaceChildren(...(choice ? [citation(choice.source)] : []));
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
    if (field.conflict) item.append(conflictReview(field));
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
  showCase(await response.json());
} catch {
  get("error").textContent = "The fictional case could not be loaded.";
  get("error").hidden = false;
}

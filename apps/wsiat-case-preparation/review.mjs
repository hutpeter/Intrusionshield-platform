import { conflictReview } from "./conflict-review.mjs";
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

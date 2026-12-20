/** Mobile field controls use only same-origin CRM APIs and store no CRM data on the device. */
type Api = (path: string, init?: RequestInit) => Promise<any>;
type Activity = { id: string; kind: "meeting" | "visit"; notes: string; occurredAt: string; version: number };
const el = <K extends keyof HTMLElementTagNameMap>(tag: K, text = "") => {
  const node = document.createElement(tag);
  node.textContent = text;
  return node;
};
const json = (method: string, body: unknown): RequestInit => ({
  method, headers: { "Content-Type": "application/json" }, body: JSON.stringify(body),
});
function input(form: HTMLFormElement, label: string, name: string, type = "text", required = true) {
  const wrapper = el("label", label);
  const result = el("input");
  result.name = name; result.type = type; result.required = required;
  if (type !== "datetime-local") result.maxLength = 300;
  wrapper.append(result); form.append(wrapper); return result;
}
function textarea(form: HTMLFormElement, value = "") {
  const label = el("label", "Notes");
  const box = el("textarea");
  box.value = value; box.required = true; box.maxLength = 2500; box.rows = 4;
  label.append(box); form.append(label); return box;
}
function submit(form: HTMLFormElement, label: string, save: () => Promise<void>, success: string) {
  const button = el("button", label);
  const status = el("p"); status.setAttribute("role", "status");
  button.type = "submit"; form.append(button, status);
  form.addEventListener("submit", async event => {
    event.preventDefault();
    if (button.disabled) return;
    button.disabled = true; status.textContent = "Saving…";
    try { await save(); status.textContent = success; }
    catch (error) { status.textContent = error instanceof Error ? error.message : "Could not save."; }
    finally { button.disabled = false; }
  });
  return status;
}
export function conferenceLead(api: Api) {
  const panel = el("details"); panel.className = "crm-field";
  panel.append(el("summary", "Capture conference lead"));
  const form = el("form");
  const name = input(form, "Full name", "name");
  name.autocomplete = "section-lead name";
  const organization = input(form, "Organization", "organization");
  organization.autocomplete = "section-lead organization";
  const email = input(form, "Email (optional)", "email", "email", false);
  email.autocomplete = "section-lead email";
  const event = input(form, "Conference or event", "event");
  submit(form, "Save lead", async () => {
    await api("/field/leads", json("POST", {
      name: name.value, organization: organization.value, email: email.value, event: event.value,
    }));
    name.value = organization.value = email.value = "";
    name.focus();
  }, "Lead recorded. No message was sent.");
  panel.append(form); return panel;
}
export function fieldActivity(api: Api, accountId: string) {
  const path = "/accounts/" + encodeURIComponent(accountId) + "/field-activities";
  const panel = el("section"); panel.className = "crm-field";
  panel.setAttribute("aria-label", "Customer activity");
  const feed = el("div");
  const form = el("form");
  const label = el("label", "Activity type");
  const kind = el("select");
  for (const [value, title] of [["meeting", "Meeting"], ["visit", "Customer visit"]]) {
    const option = el("option", title); option.value = value; kind.add(option);
  }
  label.append(kind); form.append(label);
  const occurred = input(form, "Local date and time", "occurredAt", "datetime-local");
  const now = new Date();
  occurred.value = new Date(now.getTime() - now.getTimezoneOffset() * 60_000).toISOString().slice(0, 16);
  const notes = textarea(form);
  submit(form, "Record activity", async () => {
    const date = new Date(occurred.value);
    if (Number.isNaN(date.getTime())) throw new Error("Enter a valid meeting or visit time.");
    await api(path, json("POST", { kind: kind.value, occurredAt: date.toISOString(), notes: notes.value }));
    notes.value = "";
    void refresh();
  }, "Activity recorded.");
  panel.append(el("h3", "Meetings and visits"), form, feed);
  function render(item: Activity) {
    const card = el("article");
    card.append(el("h4", item.kind === "meeting" ? "Meeting" : "Visit"),
      el("p", new Date(item.occurredAt).toLocaleString()), el("p", item.notes));
    if (item.kind === "meeting") {
      const edit = el("details"); edit.append(el("summary", "Edit meeting notes"));
      const editForm = el("form"); const updated = textarea(editForm, item.notes);
      let version = item.version;
      submit(editForm, "Save notes", async () => {
        const updatedItem: Activity = await api(path + "/" + encodeURIComponent(item.id),
          json("PATCH", { version, notes: updated.value }));
        version = updatedItem.version;
        card.querySelector("p:nth-of-type(2)")!.textContent = updatedItem.notes;
      }, "Notes updated.");
      edit.append(editForm); card.append(edit);
    }
    return card;
  }
  async function refresh() {
    try {
      const response: { items: Activity[] } = await api(path);
      feed.replaceChildren(...response.items.map(render));
      if (!response.items.length) feed.append(el("p", "No activities recorded."));
    } catch (error) {
      feed.replaceChildren(el("p", error instanceof Error ? error.message : "Could not load activities."));
    }
  }
  void refresh(); return panel;
}

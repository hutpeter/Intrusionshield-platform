import { db, home, key, today } from "./store.mjs";
import { randomUUID, randomBytes } from "node:crypto";
import { readFileSync, writeFileSync, copyFileSync, renameSync } from "node:fs";
import { join } from "node:path";
import { execFileSync } from "node:child_process";
import { createInterface } from "node:readline/promises";
const rl = createInterface({ input: process.stdin, output: process.stdout });
const ask = async (q) => (await rl.question(q + " ")).trim();
function check(ok, msg) {
  if (!ok) throw Error(msg);
}
async function expiry() {
  const d = await ask("Last active date (YYYY-MM-DD, inclusive UTC):");
  check(
    /^\d{4}-\d\d-\d\d$/.test(d) &&
      d >= today() &&
      new Date(d).toISOString().slice(0, 10) === d,
    "Enter today or a future date",
  );
  return d;
}
const cfg = join(home, "Caddyfile"),
  exe = join(home, "caddy.exe");
async function create() {
  const name = await ask("Client name:");
  check(
    name &&
      name.length <= 100 &&
      !db.prepare("SELECT id FROM client WHERE name=?").get(name),
    "Missing, long or duplicate name",
  );
  const until = await expiry();
  let text = readFileSync(cfg, "utf8");
  check(
    text.includes("basic_auth {") &&
      text.includes("reverse_proxy 127.0.0.1:9553 {"),
    "Expected original Tiger HTTPS configuration",
  );
  if (!text.includes("# Tiger trials v1")) {
    const original = text.match(
      /reverse_proxy 127\.0\.0\.1:9553 \{[^{}]+\}/,
    )?.[0];
    check(
      original?.includes("header_up -Authorization"),
      "Unexpected gateway format",
    );
    const proxy = original
      .replace("reverse_proxy ", "reverse_proxy @trial ")
      .replaceAll("9553", "9554")
      .replace(
        "header_up -Authorization",
        `header_up -Authorization
   header_up X-Tiger-Account {http.auth.user.id}
   header_up X-Tiger-Key ${key}`,
      );
    text = text.replace(
      original,
      () => `# Tiger trials v1
  @trial expression \`{http.auth.user.id}.startsWith("trial-")\`
  ${proxy}
  ${original}`,
    );
  }
  check(text.includes("X-Tiger-Key " + key), "Gateway key mismatch");
  const id = randomUUID(),
    accounts = [];
  for (const role of ["operator", "reviewer", "auditor"]) {
    const login = "trial-" + id.slice(0, 12) + "-" + role;
    const password = randomBytes(20).toString("base64url");
    const hash = execFileSync(exe, ["hash-password"], {
      input: password + "\n",
      encoding: "utf8",
    }).trim();
    check(/^\$2[aby]\$.{56}$/.test(hash), "Hashing failed");
    text = text.replace(
      "basic_auth {",
      () => `basic_auth {\n   ${login} ${hash}`,
    );
    accounts.push({ login, password, role });
  }
  writeFileSync(cfg + ".pending", text);
  execFileSync(
    exe,
    ["validate", "--adapter", "caddyfile", "--config", cfg + ".pending"],
    { stdio: "pipe" },
  );
  copyFileSync(cfg, cfg + ".before-" + id);
  db.exec("BEGIN IMMEDIATE");
  db.prepare("INSERT INTO client VALUES(?,?,?)").run(id, name, randomUUID());
  for (const a of accounts)
    db.prepare(
      "INSERT INTO account(login,tenant,role,until) VALUES(?,?,?,?)",
    ).run(a.login, id, a.role, until);
  renameSync(cfg + ".pending", cfg);
  db.exec("COMMIT");
  console.log("Tenant:", id, "  Last active:", until, "UTC");
  console.log("Save these credentials now. Passwords are displayed once.");
  for (const a of accounts) console.log(a.login, " ", a.password);
  console.log(
    "Start Tiger Trials and restart Start-Tiger-Web.cmd to enable the accounts.",
  );
}
async function manage() {
  const clients = db.prepare("SELECT * FROM client ORDER BY name").all();
  for (const [i, c] of clients.entries()) {
    console.log(i + 1, c.name, " Tenant:", c.id);
    for (const a of db
      .prepare("SELECT * FROM account WHERE tenant=? ORDER BY role")
      .all(c.id))
      console.log(
        " ",
        a.login,
        a.until,
        a.cancelled ? "Cancelled" : a.until < today() ? "Expired" : "Active",
      );
  }
  const choice = await ask(
    "N = new client, client number = edit, Enter = exit:",
  );
  if (!choice) return;
  if (choice.toLowerCase() === "n") return create();
  const c = clients[Number(choice) - 1];
  check(c, "Unknown client");
  const role = (
    await ask("Account (operator/reviewer/auditor/all):")
  ).toLowerCase();
  check(
    ["operator", "reviewer", "auditor", "all"].includes(role),
    "Invalid role",
  );
  const action = (
    await ask("D = set expiry or extend, C = cancel, R = reactivate:")
  ).toLowerCase();
  check(["d", "c", "r"].includes(action), "Invalid action");
  const until = action === "c" ? null : await expiry();
  if (
    (await ask(
      `${c.name} / ${role} / ${action === "c" ? "cancel" : action === "r" ? "reactivate through " + until : "change expiry to " + until}. Type YES to apply:`,
    )) !== "YES"
  )
    return;
  const r = db
    .prepare(
      "UPDATE account SET until=coalesce(?,until),cancelled=CASE ? WHEN 'c' THEN 1 WHEN 'r' THEN 0 ELSE cancelled END,version=version+1 WHERE tenant=? AND (role=? OR ?='all')",
    )
    .run(until, action, c.id, role, role);
  console.log(
    r.changes,
    "updated. Effective on next request. Changing dates alone leaves cancellations in place.",
  );
}
try {
  await manage();
} catch (e) {
  console.error(e.message);
  process.exitCode = 1;
} finally {
  rl.close();
  db.close();
}

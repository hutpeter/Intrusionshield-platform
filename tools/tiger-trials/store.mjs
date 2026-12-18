import { DatabaseSync } from "node:sqlite";
import { join } from "node:path";
import { mkdirSync } from "node:fs";
import { randomBytes } from "node:crypto";
export const home = join(process.env.LOCALAPPDATA, "TigerWeb");
export const dir = join(home, "trials");
mkdirSync(dir, { recursive: true });
export const db = new DatabaseSync(join(dir, "access.sqlite"));
db.exec(`PRAGMA busy_timeout=3000;
CREATE TABLE IF NOT EXISTS client(id TEXT PRIMARY KEY,name TEXT UNIQUE COLLATE NOCASE,facility TEXT);
CREATE TABLE IF NOT EXISTS account(login TEXT PRIMARY KEY,tenant TEXT,role TEXT,until TEXT,cancelled INTEGER DEFAULT 0,version INTEGER DEFAULT 1);
CREATE TABLE IF NOT EXISTS gateway(id INTEGER PRIMARY KEY, secret TEXT);`);
db.prepare("INSERT OR IGNORE INTO gateway VALUES(1,?)").run(
  randomBytes(32).toString("hex"),
);
export const key = db
  .prepare("SELECT secret FROM gateway WHERE id=1")
  .get().secret;
export const today = () => new Date().toISOString().slice(0, 10);

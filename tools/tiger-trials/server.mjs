import { createServer } from "node:http";
import { join } from "node:path";
import { db, dir, key, today } from "./store.mjs";
import { createSterilePreview } from "../../services/sterile-processing/src/development/preview.ts";
import { PreviewSqliteRepository } from "../../services/sterile-processing/src/development/sqlite.ts";
const lookup = db.prepare(
  "SELECT account.*,client.name,client.facility FROM account JOIN client ON client.id=tenant WHERE login=? AND cancelled=0 AND until>=?",
);
const repositories = new Map(),
  sessions = new Map();
createServer((req, res) => {
  res.setHeader("Cache-Control", "no-store");
  try {
    const user = req.headers["x-tiger-account"];
    const a =
      req.headers["x-tiger-key"] === key &&
      typeof user === "string" &&
      lookup.get(user, today());
    if (!a || !["operator", "reviewer", "auditor"].includes(a.role)) {
      res
        .writeHead(403)
        .end("Trial unavailable. Contact your Tiger administrator.");
      return;
    }
    delete req.headers["x-tiger-key"];
    delete req.headers["x-tiger-account"];
    let entry = sessions.get(user);
    if (!entry || entry.version !== a.version) {
      entry?.preview.dispose();
      if (!repositories.has(a.tenant))
        repositories.set(
          a.tenant,
          new PreviewSqliteRepository(join(dir, a.tenant + ".sqlite")),
        );
      const preview = createSterilePreview({
        repository: repositories.get(a.tenant),
        origin: "http://127.0.0.1:9554",
        webRoot: join(import.meta.dirname, "web"),
        trial: { name: a.name, until: a.until },
        tenantId: a.tenant,
        facilityId: a.facility,
        fixedRole: a.role === "auditor" ? "viewer" : a.role,
      });
      entry = { preview, version: a.version };
      sessions.set(user, entry);
    }
    entry.preview.app(req, res);
  } catch (e) {
    console.error(e.message);
    res.writeHead(503).end("Trial unavailable");
  }
}).listen(9554, "127.0.0.1", () =>
  console.log("Tiger trials ready. Keep this window open."),
);

import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { createServer } from "node:http";
import { once } from "node:events";
import { randomUUID } from "node:crypto";
// Optional browser QA tool, installed separately from the released Tiger runtime.
// TIGER_PLAYWRIGHT_MODULE can point to a trusted local Playwright JS entrypoint.
const { chromium } = await import(process.env.TIGER_PLAYWRIGHT_MODULE
  ? pathToFileURL(process.env.TIGER_PLAYWRIGHT_MODULE).href
  : "playwright");
import { PreviewSqliteRepository } from "../services/sterile-processing/dist/development/sqlite.js";
import { createSterilePreview } from "../services/sterile-processing/dist/development/preview.js";
import { MachineConnector } from "../services/sterile-processing/dist/seih-connector.js";
import { ConnectionDiagnostics } from "../services/sterile-processing/dist/seih-diagnostics.js";
import { ConnectionService } from "../services/sterile-processing/dist/seih-connection-service.js";
if (process.env.NODE_ENV && process.env.NODE_ENV !== "development" || process.env.RUBY_STERILE_ACCOUNT_ENABLED === "true")
  throw Error("Browser rehearsal must run in a disposable development environment, not account mode");
process.env.NODE_ENV="development"; process.env.RUBY_STERILE_PREVIEW="true";
const dir=await mkdtemp(join(tmpdir(),"tiger-browser-"));
const repo=new PreviewSqliteRepository(join(dir,"registry.sqlite"));
const server=createServer(); server.listen(0,"127.0.0.1"); await once(server,"listening");
const origin="http://127.0.0.1:"+server.address().port;
let networkCalls=0;
const connector=new MachineConnector({enabled:false,async approve(){return undefined},async resolveSecret(){return undefined}},async()=>{networkCalls++;throw Error("No network")});
const preview=createSterilePreview({repository:repo,seihProfiles:repo.seihProfiles,seihConnections:new ConnectionService(repo.seihProfiles,new ConnectionDiagnostics(connector)),origin,webRoot:fileURLToPath(new URL("../apps/sterile-processing/dist",import.meta.url))});
server.on("request",preview.app);
let browser,page;
try {
 browser=await chromium.launch({...(process.env.TIGER_CHROMIUM_EXECUTABLE ? { executablePath: process.env.TIGER_CHROMIUM_EXECUTABLE } : {}),headless:true});
 page=await browser.newPage({viewport:{width:1440,height:900}});
 page.setDefaultTimeout(15000); page.on("response",r=>{if(r.status()>=400)console.log("HTTP",r.status(),r.url())});
 const exceptions=[]; page.on("pageerror",e=>exceptions.push(e.message));
 const net=[];page.on("request",r=>{if(!r.url().startsWith(origin)&&!r.url().startsWith("data:"))net.push(r.url())});
 await page.goto(origin);
 await page.getByRole("combobox",{name:"Idioma"}).selectOption("en");
 async function login(role) {
  await page.getByRole("button",{name:new RegExp(role,"i")}).click();
  await page.getByRole("button",{name:"Enter demonstration"}).click();
  await page.getByRole("button",{name:"Equipment integration (simulation)"}).waitFor();
 }
 async function hub(){await page.getByRole("button",{name:"Equipment integration (simulation)"}).click();await page.getByRole("heading",{name:"Equipment Integration Hub",level:1}).waitFor();assert.equal(await page.getByRole("heading",{name:"Instruments",exact:true}).count(),0);}
 await login("Demo reviewer");
 const session=await (await page.request.get(origin+"/preview/session")).json();
 const seed=await page.request.post(origin+"/preview/equipment-incident-example",{headers:{origin,"x-sterile-csrf":session.csrf},data:{requestId:randomUUID()}});
 assert.equal(seed.status(),201,await seed.text());
 await hub();
 await page.getByRole("button",{name:"Restore fictional example"}).click();
 await page.getByRole("button",{name:"Validate sample and mapping"}).click();
 await page.getByText("6 records validated. No network request was made.").waitFor();
 await page.getByLabel("Replay speed").selectOption("250");
 await page.getByRole("button",{name:"Start replay"}).click();
 await page.getByText("Simulation finished. No clinical evidence was created.").waitFor();
 await page.getByText("Received 6 / 6 validated samples").waitFor();
 await page.getByRole("button",{name:"Save configuration revision"}).click();
 await page.getByText("Profile revision 1 saved.").waitFor();
 await page.getByRole("button",{name:"Load registered equipment"}).click();
 await page.getByText("Equipment loaded.").waitFor();
 await page.getByRole("group",{name:"Central machine profile registry"}).getByRole("combobox").selectOption({index:1});
 await page.getByRole("button",{name:"Assign selected saved revision"}).click();
 await page.getByText("Saved profile revision assigned. No machine connection activated.").waitFor();
 await page.getByRole("button",{name:"Check connection",exact:true}).click();
 await page.getByText("Connection status loaded.").waitFor();
 await page.getByText("disabled",{exact:true}).waitFor();
 assert.equal(networkCalls,0);
 await page.getByRole("button",{name:"Sign out"}).click();
 await login("Demo auditor"); await hub();
 assert.equal(await page.getByRole("button",{name:"Save configuration revision"}).count(),0);
 await page.getByRole("button",{name:"Load saved profiles"}).click();
 await page.getByText("Example steam sterilizer · revision 1").waitFor();
 await page.getByRole("button",{name:"Sign out"}).click();
 await login("Demo operator"); await hub();
 assert.equal(await page.getByRole("button",{name:"Check connection",exact:true}).count(),0);
 await page.getByRole("button",{name:"Validate sample and mapping"}).click();
 await page.getByText("6 records validated. No network request was made.").waitFor();
 assert.deepEqual(exceptions,[]);assert.deepEqual(net,[]);
 console.log("PASS: Chromium — reviewer simulation, saved profile, real scoped binding, disabled diagnostic; auditor and operator read-only; no JS exceptions or external network.");
} catch (error) {
 if(page) console.log("BODY", (await page.locator("body").innerText()).slice(0,5000));
 throw error;
} finally {
 await browser?.close(); await new Promise(r=>server.close(r)); preview.dispose(); repo.close(); await rm(dir,{recursive:true,force:true});
}

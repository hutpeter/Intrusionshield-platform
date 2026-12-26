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
const language = process.env.TIGER_REHEARSAL_LANGUAGE ?? "en";
if (!["en","es"].includes(language)) throw Error("TIGER_REHEARSAL_LANGUAGE must be en or es");
const es=language==="es";
const text=(en,spanish)=>es?spanish:en;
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
 await page.getByRole("combobox",{name:"Idioma"}).selectOption(language);
 async function login(role) {
  await page.getByRole("button",{name:new RegExp(role,"i")}).click();
  await page.getByRole("button",{name:text("Enter demonstration","Entrar a la demostración")}).click();
  await page.getByRole("button",{name:text("Equipment integration (simulation)","Integración de equipos (simulación)")}).waitFor();
 }
 async function hub(){await page.getByRole("button",{name:text("Equipment integration (simulation)","Integración de equipos (simulación)")}).click();await page.getByRole("heading",{name:text("Equipment Integration Hub","Integración de equipos de esterilización"),level:1}).waitFor();assert.equal(await page.getByRole("heading",{name:text("Instruments","Instrumentos"),exact:true}).count(),0);}
 await login(text("Demo reviewer","Revisor demo"));
 const session=await (await page.request.get(origin+"/preview/session")).json();
 const seed=await page.request.post(origin+"/preview/equipment-incident-example",{headers:{origin,"x-sterile-csrf":session.csrf},data:{requestId:randomUUID()}});
 assert.equal(seed.status(),201,await seed.text());
 await hub();
 if(es) {
  await page.getByRole("textbox",{name:"Registros de respuesta de ejemplo (arreglo JSON)"}).fill("not-json");
  await page.getByRole("button",{name:"Validar muestra y correspondencia"}).click();
  await page.getByRole("alert").filter({hasText:"JSON no válido."}).waitFor();
 }
 await page.getByRole("button",{name:text("Restore fictional example","Restaurar ejemplo ficticio")}).click();
 await page.getByRole("button",{name:text("Validate sample and mapping","Validar muestra y correspondencia")}).click();
 await page.getByText(text("6 records validated. No network request was made.","6 registros validados. No se realizó ninguna solicitud de red.")).waitFor();
 await page.getByLabel(text("Replay speed","Velocidad de reproducción")).selectOption("250");
 await page.getByRole("button",{name:text("Start replay","Iniciar reproducción")}).click();
 await page.getByText(text("Simulation finished. No clinical evidence was created.","Simulación finalizada. No se generó evidencia clínica.")).waitFor();
 await page.getByText(text("Received 6 / 6 validated samples","Recibidas 6 / 6 muestras validadas")).waitFor();
 if(es) {
  await page.getByRole("combobox",{name:"Idioma"}).selectOption("fr");
  await page.getByRole("heading",{name:"Intégration des équipements de stérilisation",level:1}).waitFor();
  await page.getByText("Simulation terminée. Aucune preuve clinique n’a été créée.").waitFor();
  await page.getByText("6 / 6 échantillons validés reçus").waitFor();
  await page.getByRole("combobox",{name:"Langue"}).selectOption("es");
  await page.getByText("Simulación finalizada. No se generó evidencia clínica.").waitFor();
  await page.getByText("Recibidas 6 / 6 muestras validadas").waitFor();
  await page.getByRole("img",{name:"Tendencia de Temperatura (°C) por orden de muestras"}).waitFor();
 }
 await page.getByRole("button",{name:text("Save configuration revision","Guardar revisión de configuración")}).click();
 await page.getByText(text("Profile revision 1 saved.","Revisión 1 del perfil guardada.")).waitFor();
 await page.getByRole("button",{name:text("Load registered equipment","Cargar equipos registrados")}).click();
 await page.getByText(text("Equipment loaded.","Equipos cargados.")).waitFor();
 await page.getByRole("group",{name:text("Central machine profile registry","Registro central de perfiles de equipos")}).getByRole("combobox").selectOption({index:1});
 await page.getByRole("button",{name:text("Assign selected saved revision","Asignar revisión guardada seleccionada")}).click();
 await page.getByText(text("Saved profile revision assigned. No machine connection activated.","Revisión guardada del perfil asignada. No se activó ninguna conexión a equipos.")).waitFor();
 await page.getByRole("button",{name:text("Check connection","Comprobar conexión"),exact:true}).click();
 await page.getByText(text("Connection status loaded.","Estado de conexión cargado.")).waitFor();
 await page.getByText(text("disabled","deshabilitada"),{exact:true}).waitFor();
 assert.equal(networkCalls,0);
 await page.getByRole("button",{name:text("Sign out","Salir")}).click();
 await login(text("Demo auditor","Auditor demo")); await hub();
 assert.equal(await page.getByRole("button",{name:text("Save configuration revision","Guardar revisión de configuración")}).count(),0);
 await page.getByRole("button",{name:text("Load saved profiles","Cargar perfiles guardados")}).click();
 await page.getByText(text("Example steam sterilizer · revision 1","Example steam sterilizer · revisión 1")).waitFor();
 await page.getByRole("button",{name:text("Sign out","Salir")}).click();
 await login(text("Demo operator","Operador demo")); await hub();
 assert.equal(await page.getByRole("button",{name:text("Check connection","Comprobar conexión"),exact:true}).count(),0);
 await page.getByRole("button",{name:text("Validate sample and mapping","Validar muestra y correspondencia")}).click();
 await page.getByText(text("6 records validated. No network request was made.","6 registros validados. No se realizó ninguna solicitud de red.")).waitFor();
 assert.deepEqual(exceptions,[]);assert.deepEqual(net,[]);
 console.log("PASS: Chromium ("+language+") — reviewer simulation, saved profile, real scoped binding, disabled diagnostic; auditor and operator read-only; no JS exceptions or external network.");
} catch (error) {
 if(page) console.log("BODY", (await page.locator("body").innerText()).slice(0,5000));
 throw error;
} finally {
 await browser?.close(); await new Promise(r=>server.close(r)); preview.dispose(); repo.close(); await rm(dir,{recursive:true,force:true});
}

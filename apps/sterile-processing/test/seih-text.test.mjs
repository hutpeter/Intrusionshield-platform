import { test } from "node:test";
import assert from "node:assert/strict";
import { seihText, notice, renderNotice, localError, apiNotice, seihCode, seihNumber } from "../src/seih-text.ts";

test("SEIH notices retain semantic content when locale changes", () => {
  const validated = notice("validated", {count:6});
  assert.equal(renderNotice("en",validated),"6 records validated. No network request was made.");
  assert.equal(renderNotice("es",validated),"6 registros validados. No se realizó ninguna solicitud de red.");
  assert.equal(renderNotice("fr",validated),"6 enregistrements validés. Aucune requête réseau n’a été effectuée.");
  assert.match(renderNotice("es",notice("assigned")),/No se activó ninguna conexión/);
  assert.match(seihText("es","simulation"),/sin conexión a equipos, validación clínica ni autorización de liberación/);
});

test("localized diagnostic categories do not mutate technical records or invent vendor phase values", () => {
  assert.equal(seihCode("es","failure","disabled"),"deshabilitada");
  assert.equal(seihCode("es","reference","gauge"),"manométrica");
  assert.equal(seihCode("fr","phase","exposure"),"exposition");
  assert.equal(seihCode("es","field","temperatureC"),"Temperatura (°C)");
  assert.equal(seihCode("es","phase","VENDOR_CUSTOM_7"),"VENDOR_CUSTOM_7");
  assert.equal(seihCode("es","failure","constructor"),"Desconocido");
  assert.equal(seihCode("es","failure","__proto__"),"Desconocido");
});

test("parser failures and unknown API errors are localized without leaking input text", () => {
  const sensitive = "do-not-render-this-pasted-key";
  assert.equal(localError(new SyntaxError(sensitive),"validationFailed").key,"invalidJson");
  assert.equal(localError(new Error("Incompatible mapping: temperatureC"),"validationFailed").key,"invalidMapping");
  assert.equal(localError(new Error("Use HTTPS without credentials, query parameters or fragments"),"validationFailed").key,"invalidEndpoint");
  assert.equal(localError(new Error("$.sensor.temperature: expected finite number"),"validationFailed").key,"invalidSchema");
  const rendered = renderNotice("es",localError(new Error(sensitive),"validationFailed"));
  assert.ok(!rendered.includes(sensitive));
  assert.equal(apiNotice("CONFLICT").key,"conflict");
  assert.equal(apiNotice("constructor").key,"registryFailed");
});

test("profile identifiers and displayed measurement precision are stable across locales", () => {
  const value=notice("selectedRevision",{id:"Example steam sterilizer",version:3});
  assert.match(renderNotice("es",value),/Example steam sterilizer \/ 3/);
  assert.equal(seihNumber("es",133.8),new Intl.NumberFormat("es-PE",{minimumFractionDigits:1,maximumFractionDigits:1,useGrouping:false}).format(133.8));
  assert.equal(seihNumber("fr",133.8),"133,8");
  assert.equal(seihNumber("en",133.8),"133.8");
});

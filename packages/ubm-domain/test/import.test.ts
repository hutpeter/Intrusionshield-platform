import {test} from "node:test";
import assert from "node:assert/strict";
import {UtilityLedger} from "../src/index.ts";
import {parseCsv,previewImport,commitImport,type Mapping} from "../src/import.ts";
const mapping:Mapping={accountId:"Account",invoiceNumber:"Invoice",periodStart:"Start",periodEnd:"End",invoiceDate:"Date",dueDate:"Due",quantity:"Quantity",unit:"Unit",currency:"Currency",subtotalMinor:"Subtotal",taxMinor:"Tax",totalMinor:"Total",sourceDocumentId:"Evidence"};
const header=Object.values(mapping).join(",");
const line="a,INV-1,2026-01-01,2026-02-01,2026-02-02,2026-02-28,100,kWh,USD,10000,500,10500,doc1";
function fixture(){const l=new UtilityLedger();l.createAccount("t",{id:"a",providerId:"p",accountNumber:"123",facilityId:"f",utility:"electricity",unit:"kWh",currency:"USD"});return l;}
test("CSV handles BOM, quotes, escaped quotes and line breaks",()=>{assert.deepEqual(parseCsv('\uFEFFa,b\r\n"x,y","a""b"\r\n"line\nnext",z'),[["a","b"],["x,y",'a"b'],["line\nnext","z"]]);assert.throws(()=>parseCsv('a,"bad'));});
test("preview is non-mutating and reports duplicate rows",()=>{const l=fixture();const rows=previewImport(l,"t",[header,line,line].join("\n"),mapping);assert.equal(rows[0].input?.invoiceNumber,"INV-1");assert.match(rows[1].error??"",/Duplicate/);assert.equal(l.bills("t").length,0);});
test("commit imports valid rows into review and detects replay",()=>{const l=fixture();const csv=[header,line,line.replace("INV-1","INV-2").replace(",10500,",",1,")].join("\n");const rows=commitImport(l,"t",csv,mapping);assert.equal(l.bills("t").length,2);assert.ok(rows[1].issues?.includes("total-mismatch"));assert.deepEqual(l.totals("t"),{});assert.ok(commitImport(l,"t",csv,mapping).every(r=>r.error));});
test("unknown account and malformed numbers fail row validation",()=>{const l=fixture();assert.ok(previewImport(l,"t",header+"\n"+line.replace(/^a,/, "other,"),mapping)[0].error);assert.ok(previewImport(l,"t",header+"\n"+line.replace(",100,",",NaN,"),mapping)[0].error);});

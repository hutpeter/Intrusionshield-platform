import {test} from "node:test";
import assert from "node:assert/strict";
import {UtilityLedger} from "../src/index.ts";
const account={id:"a",providerId:"p",accountNumber:"123",facilityId:"f",utility:"electricity" as const,unit:"kWh",currency:"USD"};
const bill={id:"b",accountId:"a",invoiceNumber:"INV-1",periodStart:"2026-01-01",periodEnd:"2026-02-01",invoiceDate:"2026-02-02",dueDate:"2026-02-28",quantity:100,unit:"kWh",currency:"USD",subtotalMinor:10000,taxMinor:500,totalMinor:10500,sourceDocumentId:"synthetic-doc"};
function fixture(){const l=new UtilityLedger();l.createAccount("t",account);return l;}
test("tenant isolation and unique accounts",()=>{const l=fixture();assert.equal(l.accounts("other").length,0);assert.throws(()=>l.ingest("other",bill));assert.throws(()=>l.createAccount("t",{...account,id:"a2"}));});
test("invoice approval and exact currency totals",()=>{const l=fixture();assert.deepEqual(l.ingest("t",bill).issues,[]);assert.deepEqual(l.totals("t"),{});l.approve("t","b");assert.deepEqual(l.totals("t"),{USD:"10500"});});
test("duplicate invoice and overlapping periods",()=>{const l=fixture();l.ingest("t",bill);assert.throws(()=>l.ingest("t",{...bill,id:"b2"}));assert.ok(l.ingest("t",{...bill,id:"b3",invoiceNumber:"INV-3"}).issues.includes("overlap"));});
test("invalid dates and fractional money rejected",()=>{const l=fixture();assert.throws(()=>l.ingest("t",{...bill,periodStart:"2026-02-30"}));assert.throws(()=>l.ingest("t",{...bill,totalMinor:1.5}));});
test("unreconciled totals cannot be approved",()=>{const l=fixture();assert.ok(l.ingest("t",{...bill,totalMinor:1}).issues.includes("total-mismatch"));assert.throws(()=>l.approve("t","b"));});
test("approved replacement does not double count",()=>{const l=fixture();l.ingest("t",bill);l.approve("t","b");l.ingest("t",{...bill,id:"b2",invoiceNumber:"INV-2",supersedesId:"b"});l.approve("t","b2");assert.deepEqual(l.totals("t"),{USD:"10500"});});

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { Edmq,operator,seed } from '../src/edmq.ts';
test('calculation view templates render actual synthetic service responses without runtime reference errors',()=>{
 const e=new Edmq();
 try{
  seed(e);
  const target={kind:'point' as const,id:'OTT-MTR-001',version:1},start='2026-12-25T08:00:00.000Z',end='2026-12-25T09:00:00.000Z';
  const calcRequest={target,start,end,bucket:'period' as const},calcResult=e.calculations.evaluate(operator,calcRequest);
  const billRequest={target,start,end,invoiceId:'UI-INV',accountId:'UI-ACC',site:'Ottawa Campus',scopeConfirmed:true,scopeNote:'Synthetic verified scope',billedEnergy:calcResult.totals.total!,unit:'kWh',tolerancePct:2};
  const fixture={points:e.points(operator),classifications:e.calculations.classifications(operator),virtualMeters:e.calculations.virtuals(operator),calcRequest,calcResult,billRequest,billPreview:e.calculations.previewBill(operator,billRequest)};
  const source=readFileSync(new URL('../demo/public/app.js',import.meta.url),'utf8').replace("load().then(render).catch(e=>message(e.message,true));",'');
  const rendered=runInNewContext(source+'\n({points,classifications,virtualMeters,calcRequest,calcResult,billRequest,billPreview}=fixture);({virtual:virtualView(),calculation:calculationView(),reconciliation:reconciliationView()});',{fixture,document:{querySelector:()=>({}),addEventListener:()=>{}},console});
  assert.match(rendered.virtual,/DEMO-PORTFOLIO/);assert.match(rendered.virtual,/interval-energy/);assert.match(rendered.calculation,/Complete total/);assert.match(rendered.calculation,/100\.0%/);assert.match(rendered.reconciliation,/MATCH/);assert.match(rendered.reconciliation,/Record comparison/);
 }finally{e.close();}
});

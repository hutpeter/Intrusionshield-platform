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
test('counter and publication templates render real lifecycle responses and distinguish review from release',()=>{
 const e=new Edmq();
 try{
  seed(e);const start='2026-12-25T08:00:00.000Z',end='2026-12-25T09:00:00.000Z',target={kind:'point' as const,id:'OTT-MTR-001',version:1};
  const publicationRequest={datasetId:'UI-PUB',name:'UI demo',target,start,end,allowEstimates:false,reason:'Synthetic reporting'};
  const publicationPreview=e.lifecycle.previewPublication(operator,publicationRequest);
  e.lifecycle.submitPublication(operator,publicationRequest,0,publicationPreview.previewSha256);
  const point=e.point(operator,'OTT-MTR-001');e.register(operator,{...point,id:'UI-COUNTER',windowEnd:'2026-12-25T08:45:00.000Z',max:1000});
  e.calculations.classify(operator,{pointId:'UI-COUNTER',kind:'cumulative-energy',reason:'Synthetic counter'},0);
  e.ingest(operator,[980,10,20].map((value,i)=>{const t=new Date(Date.parse(start)+i*900000).toISOString();return {pointId:'UI-COUNTER',eventId:'UIC-'+i,timestamp:t,receivedAt:t,value,unit:'kWh'};}));
  e.lifecycle.saveCounter(operator,{pointId:'UI-COUNTER',classificationVersion:1,modulus:1000,maxDelta:100,reason:'Synthetic specification'},0);
  const counterRequest={pointId:'UI-COUNTER',version:1,start,end:'2026-12-25T08:15:00.000Z'},counterResult=e.lifecycle.evaluateCounter(operator,counterRequest);
  const fixture={points:e.points(operator),classifications:e.calculations.classifications(operator),virtualMeters:e.calculations.virtuals(operator),counterProfiles:e.lifecycle.counterProfiles(operator),counterHistory:e.lifecycle.counterHistory(operator),publications:e.lifecycle.publications(operator),counterRequest,counterResult,publicationRequest,publicationPreview};
  const source=readFileSync(new URL('../demo/public/app.js',import.meta.url),'utf8').replace("load().then(render).catch(e=>message(e.message,true));",'');
  const rendered=runInNewContext(source+'\n({points,classifications,virtualMeters,counterProfiles,counterHistory,publications,counterRequest,counterResult,publicationRequest,publicationPreview}=fixture);({counter:counterView(),publication:publicationView()});',{fixture,document:{querySelector:()=>({}),addEventListener:()=>{}},console});
  assert.match(rendered.counter,/ROLLOVER_CANDIDATE/);assert.match(rendered.counter,/Propose resolution/);
  assert.match(rendered.publication,/ELIGIBLE/);assert.match(rendered.publication,/PENDING/);assert.match(rendered.publication,/Review evidence/);assert.doesNotMatch(rendered.publication,/Export version/);
 }finally{e.close();}
});

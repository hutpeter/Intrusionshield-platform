import {test} from 'node:test';
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import {createDemo} from '../demo/server.ts';
import {extractCandidates} from '../demo/evidence.ts';

// A tiny self-contained, synthetic digital PDF with a valid xref table.
function fixture(lines:string[]){
 const stream='BT /F1 14 Tf 50 750 Td '+lines.map((s,i)=>(i?'0 -22 Td ':'')+'('+s.replace(/[()\\]/g,'\\$&')+') Tj').join('\n')+' ET';
 const objects=['<< /Type /Catalog /Pages 2 0 R >>','<< /Type /Pages /Kids [3 0 R] /Count 1 >>','<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>','<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>','<< /Length '+Buffer.byteLength(stream)+' >>\nstream\n'+stream+'\nendstream'];
 let pdf='%PDF-1.4\n';const offsets=[0];for(const [i,obj] of objects.entries()){offsets.push(Buffer.byteLength(pdf));pdf+=(i+1)+' 0 obj\n'+obj+'\nendobj\n';}
 const xref=Buffer.byteLength(pdf);pdf+='xref\n0 6\n0000000000 65535 f \n'+offsets.slice(1).map(n=>String(n).padStart(10,'0')+' 00000 n \n').join('')+'trailer\n<< /Size 6 /Root 1 0 R >>\nstartxref\n'+xref+'\n%%EOF\n';return Buffer.from(pdf);
}
const hasPoppler=['pdfinfo','pdftotext','pdftoppm'].every(c=>spawnSync(c,['-v']).status===0);
test('extraction only suggests unambiguous explicit minor-unit values and tracks source page',()=>{
 const c=extractCandidates([{page:1,method:'text',text:'Invoice number: A1\nInvoice date: 2026-01-01\nTotal: 12.99\nSubtotal minor units: 1000\nQuantity: 100'},{page:2,method:'ocr',text:'Quantity: 200\nTax minor units: 50'}]);
 assert.equal(c.invoiceNumber.value,'A1');assert.equal(c.invoiceDate.value,'2026-01-01');assert.equal(c.quantity,undefined);assert.equal(c.totalMinor,undefined);assert.equal(c.taxMinor.page,2);assert.equal(c.taxMinor.method,'ocr');
});
test('PDF ingestion keeps exact original, stages only, supports audited correction and approval',{skip:!hasPoppler},async()=>{
 const server=createDemo(2,3);await new Promise<void>(r=>server.listen(0,'127.0.0.1',r));const addr=server.address();assert.ok(addr&&typeof addr!=='string');const base='http://127.0.0.1:'+addr.port+'/api/';
 const post=(p:string,data:unknown)=>fetch(base+p,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(data)});
 const get=async(p:string)=>(await fetch(base+p)).json();
 try{
  const pdf=fixture(['Synthetic utility invoice','Account ID: account-0002','Invoice number: PDF-DEMO-01','Period start: 2021-04-01','Period end: 2021-05-01','Invoice date: 2021-05-01','Due date: 2021-06-01','Quantity: 100','Unit: kWh','Currency: USD','Subtotal minor units: 1000','Tax minor units: 50','Total minor units: 1100']);
  assert.equal((await post('evidence/upload',{name:'invalid.pdf',base64:Buffer.from('not PDF').toString('base64')})).status,400);
  const upload=await post('evidence/upload',{name:'synthetic.pdf',base64:pdf.toString('base64')});assert.equal(upload.status,201,await upload.clone().text());const d=await upload.json();
  assert.equal(d.pages[0].method,'text');assert.equal(d.candidates.invoiceNumber.value,'PDF-DEMO-01');assert.equal(d.candidates.totalMinor.value,'1100');assert.equal(d.sha256,createHash('sha256').update(pdf).digest('hex'));
  const original=await fetch(base+'evidence/original?id='+d.id);assert.deepEqual(Buffer.from(await original.arrayBuffer()),pdf);assert.match(original.headers.get('content-disposition')??'',/attachment/);
  const preview=await fetch(base+'evidence/page?id='+d.id+'&page=1');assert.equal(preview.status,200);assert.equal(preview.headers.get('content-type'),'image/png');assert.deepEqual(Buffer.from(await preview.arrayBuffer()).subarray(0,8),Buffer.from([137,80,78,71,13,10,26,10]));
  assert.equal((await post('evidence/upload',{name:'duplicate.pdf',base64:pdf.toString('base64')})).status,400);
  const values=Object.fromEntries(Object.entries(d.candidates).map(([k,v]:[string,any])=>[k,v.value]));
  assert.equal((await post('evidence/commit',{...values,evidenceId:d.id,confirm:false})).status,400);
  const staged=await post('evidence/commit',{...values,evidenceId:d.id,confirm:true});assert.equal(staged.status,201,await staged.clone().text());const {bill,issues}=await staged.json();assert.equal(bill.status,'review');assert.deepEqual(issues,['total-mismatch']);
  assert.equal((await post('approve',{id:bill.id})).status,400);assert.equal((await post('evidence/commit',{...values,evidenceId:d.id,confirm:true})).status,400);
  const detail=await get('bill/detail?id='+bill.id);const correction={...values,id:bill.id,version:detail.version,totalMinor:1050,reason:'Adjudicated arithmetic mismatch in synthetic test',confirm:true};
  assert.equal((await post('bill/correct',correction)).status,200);assert.equal((await post('bill/correct',correction)).status,400);
  assert.equal((await post('approve',{id:bill.id})).status,200);const approved=await get('bill/detail?id='+bill.id);assert.equal(approved.status,'approved');assert.equal(approved.totalMinor,1050);assert.equal(approved.audit.length,3);assert.equal((await post('bill/correct',{...correction,version:approved.version})).status,400);
  assert.equal((await get('evidence/detail?id='+d.id)).state,'linked');
  const audit=await get('audit');assert.equal(audit.length,4);assert.equal(audit[0].action,'bill-approved');
 }finally{await new Promise<void>((resolve,reject)=>server.close(e=>e?reject(e):resolve()));}
});

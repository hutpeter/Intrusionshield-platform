import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {createHash,randomUUID} from 'node:crypto';
import {mkdtempSync,writeFileSync,readFileSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';

const run=promisify(execFile);
const MAX_BYTES=8*1024*1024,MAX_PAGES=10,MAX_DOCS=20;
type Page={page:number;method:'text'|'ocr';text:string};
type FieldEvidence={value:string;page:number;method:Page['method'];line:string};
export type Evidence={id:string;name:string;sha256:string;size:number;uploadedAt:string;pages:Page[];candidates:Record<string,FieldEvidence>;state:'staged'|'linked';billId?:string};
const labels:Record<string,RegExp>={
 accountId:/^(?:account(?: id| number)?)[ :]+(.+)$/i,invoiceNumber:/^(?:invoice number|invoice no\.?|invoice id)[ :]+(.+)$/i,
 periodStart:/^(?:period start|billing start)[ :]+(.+)$/i,periodEnd:/^(?:period end|billing end)[ :]+(.+)$/i,
 invoiceDate:/^invoice date[ :]+(.+)$/i,dueDate:/^due date[ :]+(.+)$/i,
 quantity:/^(?:quantity|usage|consumption)[ :]+(.+)$/i,unit:/^unit[ :]+(.+)$/i,currency:/^currency[ :]+(.+)$/i,
 subtotalMinor:/^subtotal(?: minor units)?[ :]+(.+)$/i,taxMinor:/^tax(?: minor units)?[ :]+(.+)$/i,totalMinor:/^(?:total|total due)(?: minor units)?[ :]+(.+)$/i
};
// Only known labels and unambiguous ISO dates / numbers are suggested. Amount labels
// without "minor units" are deliberately not interpreted as cents.
export function extractCandidates(pages:Page[]){
 const matches=new Map<string,FieldEvidence[]>();
 for(const page of pages)for(const line of page.text.split(/\r?\n/).map(l=>l.trim()))for(const [field,pattern] of Object.entries(labels)){
  const match=pattern.exec(line);if(!match)continue;const value=match[1].trim();
  if(field.endsWith('Date')||field.startsWith('period')){if(!/^\d{4}-\d{2}-\d{2}$/.test(value))continue;}
  if(field.endsWith('Minor')&&(!/minor units/i.test(line)||!(/^-?\d+$/.test(value))))continue;
  if(field==='quantity'&&!/^-?\d+(\.\d+)?$/.test(value))continue;
  if(field==='currency'&&!/^(USD|CAD|EUR)$/.test(value))continue;
  if(value.length>128||!value)continue;
  const entries=matches.get(field)??[];entries.push({value,page:page.page,method:page.method,line});matches.set(field,entries);
 }
 return Object.fromEntries([...matches].filter(([,v])=>v.every(x=>x.value===v[0].value)).map(([k,v])=>[k,v[0]]));
}
export class EvidenceStore{
 #dir=mkdtempSync(join(tmpdir(),'ruby-ubm-evidence-'));
 #docs=new Map<string,Evidence>();
 #busy=false;
 #closed=false;
 list(){return [...this.#docs.values()].map(({pages,candidates,...meta})=>({...meta,pageCount:pages.length,extractedFields:Object.keys(candidates).length})).reverse();}
 get(id:string){const d=this.#docs.get(id);if(!d)throw Error('Evidence not found');return d;}
 original(id:string){this.get(id);return readFileSync(join(this.#dir,id+'.pdf'));}
 async preview(id:string,page:number){
  const d=this.get(id);if(!Number.isSafeInteger(page)||page<1||page>d.pages.length)throw Error('Invalid evidence page');
  if(this.#busy)throw Error('Evidence processor busy');this.#busy=true;
  try{const {stdout}=await run('pdftoppm',['-f',String(page),'-l',String(page),'-scale-to','1600','-singlefile','-png',join(this.#dir,id+'.pdf')],{timeout:10_000,maxBuffer:8*1024*1024,encoding:'buffer',windowsHide:true});return stdout;}
  finally{this.#busy=false;}
 }
 link(id:string,billId:string){const d=this.get(id);if(d.state!=='staged')throw Error('Evidence is already linked');d.state='linked';d.billId=billId;}
 close(){this.#closed=true;rmSync(this.#dir,{recursive:true,force:true});}
 async upload(name:unknown,base64:unknown){
  if(this.#closed||this.#busy)throw Error('Evidence processor busy; retry after current document');
  if(typeof name!=='string'||!name.toLowerCase().endsWith('.pdf')||name.length>200||typeof base64!=='string'||base64.length>Math.ceil(MAX_BYTES/3)*4||base64.length%4!==0||!/^[A-Za-z0-9+/]*={0,2}$/.test(base64))throw Error('Expected a PDF file up to 8 MB');
  const data=Buffer.from(base64,'base64');if(data.length>MAX_BYTES||data.subarray(0,5).toString()!=='%PDF-')throw Error('Expected a valid PDF file up to 8 MB');
  const sha256=createHash('sha256').update(data).digest('hex');if([...this.#docs.values()].some(d=>d.sha256===sha256))throw Error('Duplicate original document');
  if(this.#docs.size>=MAX_DOCS)throw Error('Demo evidence limit reached (20 documents)');
  this.#busy=true;const id=randomUUID(),file=join(this.#dir,id+'.pdf'),raster=join(this.#dir,id+'-scan');
  try{
   writeFileSync(file,data,{mode:0o600,flag:'wx'});
   const opts={timeout:10_000,maxBuffer:1024*1024,windowsHide:true};
   const {stdout:info}=await run('pdfinfo',[file],opts);
   const count=Number(/^Pages:\s+(\d+)/m.exec(info)?.[1]);if(!Number.isSafeInteger(count)||count<1||count>MAX_PAGES)throw Error('PDF must contain 1–10 pages');
   const {stdout:text}=await run('pdftotext',['-layout','-enc','UTF-8',file,'-'],opts);
   const raw=text.split('\f');const pages:Page[]=[];
   for(let i=0;i<count;i++){
    let pageText=(raw[i]??'').trim();let method:Page['method']='text';
    if(pageText.replace(/\s/g,'').length<20){
     // Bounded raster size and subprocess time; this is not a sandbox for untrusted PDFs.
     await run('pdftoppm',['-f',String(i+1),'-l',String(i+1),'-scale-to','1800','-singlefile','-png',file,raster],opts);
     const result=await run('tesseract',[raster+'.png','stdout','-l','eng','--psm','6'],{...opts,timeout:15_000});pageText=result.stdout.trim();method='ocr';rmSync(raster+'.png',{force:true});
    }
    if(pageText.length>50_000)throw Error('Extracted page text exceeds demo limit');
    pages.push({page:i+1,method,text:pageText});
   }
   if(this.#closed)throw Error('Demo closed');
   const doc:Evidence={id,name:name.replace(/[\x00-\x1f\x7f]/g,'_'),sha256,size:data.length,uploadedAt:new Date().toISOString(),pages,candidates:extractCandidates(pages),state:'staged'};this.#docs.set(id,doc);return doc;
  }catch(e){rmSync(file,{force:true});rmSync(raster+'.png',{force:true});if(e instanceof Error&&['PDF must contain 1–10 pages','Extracted page text exceeds demo limit','Demo closed'].includes(e.message))throw e;throw Error('PDF extraction failed; check file and Poppler/Tesseract installation');}
  finally{this.#busy=false;}
 }
}

import {createHash} from "node:crypto";
import {UtilityLedger,type Bill,type Issue} from "./index.ts";
type Input=Omit<Bill,"tenantId"|"status">;
const fields=["accountId","invoiceNumber","periodStart","periodEnd","invoiceDate","dueDate","quantity","unit","currency","subtotalMinor","taxMinor","totalMinor"] as const;
type Field=typeof fields[number];
export type Mapping=Record<Field,string>&{sourceDocumentId?:string};
export type ImportRow={row:number;input?:Input;issues?:Issue[];error?:string};
export function parseCsv(text:string):string[][]{
 if(Buffer.byteLength(text)>20_000_000)throw Error("CSV too large");
 const rows:string[][]=[];let row:string[]=[],cell="",quoted=false,closed=false;
 const endCell=()=>{row.push(cell);cell="";closed=false;};
 const endRow=()=>{endCell();if(row.some(x=>x!==""))rows.push(row);row=[];if(rows.length>30001)throw Error("Too many rows");};
 text=text.replace(/^\uFEFF/,"");
 for(let i=0;i<text.length;i++){const c=text[i];
  if(quoted){if(c==='"'){if(text[i+1]==='"'){cell+='"';i++;}else{quoted=false;closed=true;}}else cell+=c;continue;}
  if(c===","){endCell();continue;}if(c==="\r"||c==="\n"){if(c==="\r"&&text[i+1]==="\n")i++;endRow();continue;}
  if(closed)throw Error("Unexpected text after quoted cell");if(c==='"'){if(cell)throw Error("Unexpected quote");quoted=true;}else cell+=c;
 }
 if(quoted)throw Error("Unclosed quoted cell");if(cell||row.length||closed)endRow();return rows;
}
function numeric(v:string,integer:boolean){if(!/^-?\d+(?:\.\d+)?$/.test(v))throw Error("Invalid numeric field");const n=Number(v);if(!Number.isFinite(n)||(integer&&!Number.isSafeInteger(n)))throw Error("Invalid numeric field");return n;}
/** Dry-run on isolated ledger; existing approved and review records are replayed as review to validate keys and overlaps. */
export function previewImport(ledger:UtilityLedger,tenant:string,csv:string,mapping:Mapping):ImportRow[]{
 const [header,...rows]=parseCsv(csv);if(!header||new Set(header).size!==header.length)throw Error("Missing or duplicate headers");
 const indexes=new Map(header.map((h,i)=>[h,i]));for(const f of fields)if(!indexes.has(mapping[f]))throw Error("Missing mapped column: "+f);
 if(mapping.sourceDocumentId&&!indexes.has(mapping.sourceDocumentId))throw Error("Missing evidence column");
 const shadow=new UtilityLedger();for(const {tenantId,...a} of ledger.accounts(tenant))shadow.createAccount(tenant,a);
 for(const {tenantId,status,...b} of ledger.bills(tenant))shadow.ingest(tenant,b);
 return rows.map((row,i)=>{try{
  if(row.length!==header.length)throw Error("Column count mismatch");
  const get=(f:Field)=>row[indexes.get(mapping[f])!].trim();
  const accountId=get("accountId"),invoiceNumber=get("invoiceNumber");
  const source=mapping.sourceDocumentId?row[indexes.get(mapping.sourceDocumentId)!].trim():"";
  const input:Input={id:createHash("sha256").update(JSON.stringify([tenant,accountId,invoiceNumber])).digest("hex"),accountId,invoiceNumber,periodStart:get("periodStart"),periodEnd:get("periodEnd"),invoiceDate:get("invoiceDate"),dueDate:get("dueDate"),quantity:numeric(get("quantity"),false),unit:get("unit"),currency:get("currency"),subtotalMinor:numeric(get("subtotalMinor"),true),taxMinor:numeric(get("taxMinor"),true),totalMinor:numeric(get("totalMinor"),true),...(source?{sourceDocumentId:source}:{})};
  const {issues}=shadow.ingest(tenant,input);return {row:i+2,input,issues};
 }catch(e){return {row:i+2,error:e instanceof Error?e.message:"Invalid row"};}});
}
/** Explicit partial commit; revalidates against current ledger, leaves all bills in review. */
export function commitImport(ledger:UtilityLedger,tenant:string,csv:string,mapping:Mapping):ImportRow[]{
 return previewImport(ledger,tenant,csv,mapping).map(row=>{if(!row.input)return row;try{const {issues}=ledger.ingest(tenant,row.input);return {...row,issues};}catch(e){return {row:row.row,error:e instanceof Error?e.message:"Commit failed"};}});
}

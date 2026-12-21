export type Utility="electricity"|"gas"|"water"|"wastewater"|"district-heating"|"district-cooling"|"propane"|"oil"|"solar-export"|"waste";
export type UtilityAccount=Readonly<{tenantId:string;id:string;providerId:string;accountNumber:string;facilityId:string;utility:Utility;unit:string;currency:string}>;
export type Bill=Readonly<{tenantId:string;id:string;accountId:string;invoiceNumber:string;periodStart:string;periodEnd:string;invoiceDate:string;dueDate:string;quantity:number;unit:string;currency:string;subtotalMinor:number;taxMinor:number;totalMinor:number;sourceDocumentId?:string;status:"review"|"approved";supersedesId?:string}>;
export type Issue="overlap"|"negative-consumption"|"total-mismatch"|"missing-evidence";
const utilityTypes=new Set(["electricity","gas","water","wastewater","district-heating","district-cooling","propane","oil","solar-export","waste"]);
function keyPart(v:string){if(typeof v!=="string"||!v||v!==v.trim()||v.length>128)throw Error("Invalid identifier");return v;}
const key=(...parts:string[])=>JSON.stringify(parts.map(keyPart));
function date(v:string){if(typeof v!=="string"||!/^\d{4}-\d{2}-\d{2}$/.test(v)||!Number.isFinite(Date.parse(v))||new Date(v).toISOString().slice(0,10)!==v)throw Error("Invalid date");return v;}
function money(v:number){if(!Number.isSafeInteger(v))throw Error("Money must be integer minor units");return v;}
export class UtilityLedger {
 #accounts=new Map<string,UtilityAccount>();
 #bills=new Map<string,Bill>();
 #invoiceKeys=new Set<string>();
 #accountKeys=new Set<string>();
 #byAccount=new Map<string,Set<string>>();
 #superseded=new Set<string>();
 createAccount(tenant:string,input:Omit<UtilityAccount,"tenantId">):UtilityAccount{
  const k=key(tenant,input.id);key(input.providerId,input.accountNumber,input.facilityId,input.unit);
  if(!utilityTypes.has(input.utility)||!/^[A-Z]{3}$/.test(input.currency))throw Error("Invalid utility or currency");
  const externalKey=key(tenant,input.providerId,input.accountNumber);
  if(this.#accounts.has(k)||this.#accountKeys.has(externalKey))throw Error("Duplicate account");
  const account=Object.freeze({...input,tenantId:tenant});this.#accounts.set(k,account);this.#accountKeys.add(externalKey);return account;
 }
 accounts(tenant:string){keyPart(tenant);return [...this.#accounts.values()].filter(a=>a.tenantId===tenant);}
 bills(tenant:string){keyPart(tenant);return [...this.#bills.values()].filter(b=>b.tenantId===tenant);}
 ingest(tenant:string,input:Omit<Bill,"tenantId"|"status">):{bill:Bill;issues:Issue[]}{
  const k=key(tenant,input.id),a=this.#accounts.get(key(tenant,input.accountId));
  if(!a)throw Error("Account not found");
  const invoiceKey=key(tenant,a.providerId,a.id,input.invoiceNumber);
  if(this.#bills.has(k)||this.#invoiceKeys.has(invoiceKey))throw Error("Duplicate invoice");
  this.#validateFields(input,a);
  if(input.supersedesId!==undefined){const prior=this.#bills.get(key(tenant,input.supersedesId));if(!prior||prior.accountId!==a.id||this.#superseded.has(key(tenant,prior.id)))throw Error("Invalid revision");}
  const bill=Object.freeze({...input,tenantId:tenant,status:"review" as const});
  const issues=this.#issues(bill);
  this.#bills.set(k,bill);this.#invoiceKeys.add(invoiceKey);
  const accountKey=key(tenant,a.id);let ids=this.#byAccount.get(accountKey);if(!ids){ids=new Set();this.#byAccount.set(accountKey,ids);}ids.add(k);
  if(bill.supersedesId)this.#superseded.add(key(tenant,bill.supersedesId));return {bill,issues};
 }
 #validateFields(input:Omit<Bill,"tenantId"|"status">,a:UtilityAccount){
  for(const d of [input.periodStart,input.periodEnd,input.invoiceDate,input.dueDate])date(d);
  if(input.periodStart>=input.periodEnd||input.invoiceDate>input.dueDate)throw Error("Invalid billing dates");
  if(input.currency!==a.currency||input.unit!==a.unit||!Number.isFinite(input.quantity))throw Error("Invalid consumption or currency");
  for(const n of [input.subtotalMinor,input.taxMinor,input.totalMinor])money(n);
  if(input.sourceDocumentId!==undefined)keyPart(input.sourceDocumentId);
 }
 /** Edit a review record without changing identity or approval history. Caller must retain audit evidence. */
 correctReview(tenant:string,id:string,change:Pick<Bill,"periodStart"|"periodEnd"|"invoiceDate"|"dueDate"|"quantity"|"subtotalMinor"|"taxMinor"|"totalMinor"|"sourceDocumentId">):{bill:Bill;issues:Issue[]}{
  const k=key(tenant,id),old=this.#bills.get(k);if(!old)throw Error("Bill not found");
  if(old.status!=="review"||this.#superseded.has(k))throw Error("Only active review bills can be corrected");
  const next=Object.freeze({...old,periodStart:change.periodStart,periodEnd:change.periodEnd,invoiceDate:change.invoiceDate,dueDate:change.dueDate,quantity:change.quantity,subtotalMinor:change.subtotalMinor,taxMinor:change.taxMinor,totalMinor:change.totalMinor,sourceDocumentId:change.sourceDocumentId});
  this.#validateFields(next,this.#accounts.get(key(tenant,old.accountId))!);
  const issues=this.#issues(next);this.#bills.set(k,next);return {bill:next,issues};
 }
 #issues(b:Bill):Issue[]{
  const issues:Issue[]=[];
  if(b.quantity<0)issues.push("negative-consumption");
  if(BigInt(b.subtotalMinor)+BigInt(b.taxMinor)!==BigInt(b.totalMinor))issues.push("total-mismatch");
  if(!b.sourceDocumentId)issues.push("missing-evidence");
  for(const k of this.#byAccount.get(key(b.tenantId,b.accountId))??[]){const x=this.#bills.get(k)!;if(x.id!==b.id&&x.id!==b.supersedesId&&!this.#superseded.has(k)&&x.periodStart<b.periodEnd&&b.periodStart<x.periodEnd){issues.push("overlap");break;}}
  return issues;
 }
 reviewIssues(tenant:string,id:string):Issue[]{
  const b=this.#bills.get(key(tenant,id));if(!b)throw Error("Bill not found");return this.#issues(b);
 }
 approve(tenant:string,id:string):Bill{
  const k=key(tenant,id),b=this.#bills.get(k);if(!b)throw Error("Bill not found");
  if(this.#superseded.has(k))throw Error("Superseded bill cannot be approved");
  if(this.#issues(b).length)throw Error("Unresolved billing exceptions");
  const approved=Object.freeze({...b,status:"approved" as const});this.#bills.set(k,approved);return approved;
 }
 /** Atomic in-memory undo of an unchanged set of original (non-revision) review bills.
  * Expected immutable objects must come from this ledger at import time. Callers retain batch/audit history.
  * Approved, edited, replaced and foreign-tenant bills are never removed. */
 rollbackImportedReviews(tenant:string,expected:readonly Bill[]):readonly Bill[]{
  keyPart(tenant);
  if(!expected.length||new Set(expected.map(b=>b.id)).size!==expected.length)throw Error("Invalid rollback batch");
  const records=expected.map(b=>{
   const k=key(tenant,b.id),current=this.#bills.get(k);
   if(b.tenantId!==tenant||current!==b||b.status!=="review"||b.supersedesId||this.#superseded.has(k))
    throw Error("Rollback blocked: an imported bill was approved, changed, replaced or is missing");
   const a=this.#accounts.get(key(tenant,b.accountId))!;
   return {b,k,invoiceKey:key(tenant,a.providerId,a.id,b.invoiceNumber),accountKey:key(tenant,a.id)};
  });
  // Validate the complete batch before modifying any index; no async boundary.
  for(const {k,invoiceKey,accountKey} of records){
   this.#bills.delete(k);this.#invoiceKeys.delete(invoiceKey);
   const ids=this.#byAccount.get(accountKey)!;ids.delete(k);if(!ids.size)this.#byAccount.delete(accountKey);
  }
  return Object.freeze(records.map(r=>r.b));
 }
 totals(tenant:string):Record<string,string>{
  const bills=this.bills(tenant).filter(b=>b.status==="approved");
  const replaced=new Set(bills.map(b=>b.supersedesId).filter(Boolean));
  const totals=new Map<string,bigint>();
  for(const b of bills){if(replaced.has(b.id))continue;totals.set(b.currency,(totals.get(b.currency)??0n)+BigInt(b.totalMinor));}
  return Object.fromEntries([...totals].map(([c,n])=>[c,n.toString()]));
 }
}


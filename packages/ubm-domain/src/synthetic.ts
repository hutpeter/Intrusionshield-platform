import {UtilityLedger} from "./index.ts";
import type {Mapping} from "./import.ts";
export const syntheticMapping:Mapping={accountId:"accountId",invoiceNumber:"invoiceNumber",periodStart:"periodStart",periodEnd:"periodEnd",invoiceDate:"invoiceDate",dueDate:"dueDate",quantity:"quantity",unit:"unit",currency:"currency",subtotalMinor:"subtotalMinor",taxMinor:"taxMinor",totalMinor:"totalMinor",sourceDocumentId:"sourceDocumentId"};
function month(i:number){return new Date(Date.UTC(2021,i,1)).toISOString().slice(0,10);}
export function syntheticPortfolio(accountCount=500,months=60){
 if(!Number.isSafeInteger(accountCount)||!Number.isSafeInteger(months)||accountCount<1||months<1||accountCount*months>30000)throw Error("Invalid synthetic portfolio size");
 const ledger=new UtilityLedger(),tenant="synthetic-demo";
 const lines=[Object.values(syntheticMapping).join(",")];
 let totalMinor=0n;
 for(let a=0;a<accountCount;a++){
  const id="account-"+String(a+1).padStart(4,"0");
  ledger.createAccount(tenant,{id,providerId:"synthetic-provider",accountNumber:id,facilityId:"facility-"+(a%125+1),utility:"electricity",unit:"kWh",currency:"USD"});
  for(let m=0;m<months;m++){
   const quantity=1000+(a%50)*20+(m%12)*100;
   const subtotal=quantity*14,tax=Math.round(subtotal*0.05),total=subtotal+tax;
   const invoice=id+"-"+month(m);
   lines.push([id,invoice,month(m),month(m+1),month(m+1),month(m+2),quantity,"kWh","USD",subtotal,tax,total,"synthetic-evidence-"+invoice].join(","));
   totalMinor+=BigInt(total);
  }
 }
 return {ledger,tenant,csv:lines.join("\n"),expectedTotalMinor:totalMinor.toString(),expectedCount:accountCount*months};
}

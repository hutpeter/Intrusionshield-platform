import type {Account,AccountContact} from "./accounts.ts";
export type Customer360 = {account:Account;contacts:AccountContact[]};
const escape=(v:string)=>v.replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]??c));
/** Read-only accessible preview. Data must come from authorized customer360 service. */
export function renderCustomer360(data:Customer360):string {
 const a=data.account;
 return `<main class="crm-customer"><header><p>Ruby CRM / Customer 360</p><h1>${escape(a.name)}</h1><p>${escape(a.industry)}</p></header><section aria-labelledby="contacts-title"><h2 id="contacts-title">Contacts (${data.contacts.length})</h2>${data.contacts.length?`<ul>${data.contacts.map(c=>`<li><strong>${escape(c.displayName)}</strong><p>${escape(c.email)}</p></li>`).join("")}</ul>`:"<p>No contacts recorded.</p>"}</section><section><h2>Enterprise integrations</h2><p>Products, support, contracts and activity: integration pending.</p></section></main>`;
}

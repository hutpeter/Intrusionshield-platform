import {conferenceLead,fieldActivity} from "./field-ui.ts";
/** Browser UI: mount only in an authenticated, same-origin Ruby application. */
export function mountCrm(root:HTMLElement, apiBase="/crm",options:{field?:boolean}={}) {
 root.classList.add("crm-shell");
 let generation=0, offset=0, query="";
 const pageSize=20;
 const make=(tag:string,text="")=>{const e=document.createElement(tag);e.textContent=text;return e;};
 const heading=make("h1","Ruby CRM");const search=document.createElement("input");search.placeholder="Search customers";search.setAttribute("aria-label","Search customers");
 const status=make("p");status.setAttribute("role","status");
 const directory=make("section");directory.setAttribute("aria-label","Customer directory");
 const detail=make("section");detail.setAttribute("aria-label","Customer 360");
 const prev=make("button","Previous") as HTMLButtonElement,next=make("button","Next") as HTMLButtonElement;
 const form=document.createElement("form");const submit=make("button","Search");form.append(search,submit);
 const create=make("section");create.setAttribute("aria-label","Create customer");
 root.replaceChildren(heading,form,status,create,directory,prev,next,detail);
 async function api(path:string,init?:RequestInit){const response=await fetch(apiBase+path,{...init,credentials:"same-origin",headers:{"Accept":"application/json",...(init?.headers??{})}});if(response.status===409)throw new Error(init?.method==="PATCH"?"Notes changed. Reopen the account and review the latest version.":"A lead with this email is already recorded.");if(!response.ok)throw new Error("Request failed ("+response.status+")");return response.json();}
 let removeConnectionListener=()=>{};
 if(options.field){
  const connection=make("p");connection.setAttribute("role","status");
  root.insertBefore(connection,create);
  root.insertBefore(conferenceLead(api),create);
  const updateConnection=()=>{connection.textContent=navigator.onLine?"":"Offline. Reconnect before opening records or submitting changes.";};
  updateConnection();window.addEventListener("online",updateConnection);window.addEventListener("offline",updateConnection);
  removeConnectionListener=()=>{window.removeEventListener("online",updateConnection);window.removeEventListener("offline",updateConnection);};
 }
 function editor(title:string,fields:{name:string;label:string;value?:string;type?:string}[],save:(values:Record<string,string>)=>Promise<void>){
  const container=make("section");container.append(make("h3",title));
  const edit=document.createElement("form");const feedback=make("p");feedback.setAttribute("role","status");
  const inputs:HTMLInputElement[]=[];
  for(const field of fields){const label=document.createElement("label");label.textContent=field.label;const input=document.createElement("input");input.name=field.name;input.type=field.type??"text";input.value=field.value??"";input.required=true;input.maxLength=300;label.append(input);edit.append(label);inputs.push(input);}
  const button=make("button","Save") as HTMLButtonElement;button.type="submit";edit.append(button);
  edit.addEventListener("submit",async e=>{e.preventDefault();if(button.disabled)return;button.disabled=true;feedback.textContent="Saving…";try{await save(Object.fromEntries(inputs.map(i=>[i.name,i.value.trim()])));feedback.textContent="Saved.";}catch(error){feedback.textContent=error instanceof Error?error.message:"Unable to save";}finally{button.disabled=false;}});
  container.append(edit,feedback);return container;
 }
 const write=(path:string,method:string,data:Record<string,string>)=>api(path,{method,headers:{"Content-Type":"application/json"},body:JSON.stringify(data)});
 create.append(editor("New customer",[{name:"name",label:"Organization name"},{name:"industry",label:"Industry"}],async values=>{await write("/accounts","POST",values);query="";search.value="";offset=0;await load();}));
 async function load(){
  const seq=++generation;status.textContent="Loading customers…";directory.replaceChildren();detail.replaceChildren();prev.disabled=next.disabled=true;
  try{const data=await api("/accounts?"+new URLSearchParams({q:query,offset:String(offset),limit:String(pageSize)}));if(seq!==generation)return;
   status.textContent=data.total+" customers";prev.disabled=offset===0;next.disabled=offset+pageSize>=data.total;
   for(const a of data.items){const button=make("button",a.name+" — "+a.industry);button.addEventListener("click",()=>void select(a.id));directory.append(button);}
   if(!data.items.length)directory.append(make("p","No matching customers."));
  }catch(e){if(seq===generation)status.textContent=e instanceof Error?e.message:"Unable to load customers";}
 }
 let detailGeneration=0;
 async function select(id:string){
  const seq=++detailGeneration, listSeq=generation;detail.replaceChildren(make("p","Loading customer…"));
  try{const data=await api("/accounts/"+encodeURIComponent(id));if(seq!==detailGeneration||listSeq!==generation)return;
   const a=data.account;detail.replaceChildren(make("h2",a.name),make("p",a.industry),make("h3","Contacts"));
   const list=make("ul");for(const c of data.contacts)list.append(make("li",c.displayName+" — "+c.email));detail.append(list);
   if(!data.contacts.length)detail.append(make("p","No contacts recorded."));
   detail.append(editor("Edit customer",[{name:"name",label:"Organization name",value:a.name},{name:"industry",label:"Industry",value:a.industry}],async values=>{
    await write("/accounts/"+encodeURIComponent(id),"PATCH",values);
    if(seq===detailGeneration&&listSeq===generation){await load();if(generation===listSeq+1)await select(id);}
   }));
   detail.append(editor("Add contact",[{name:"displayName",label:"Contact name"},{name:"email",label:"Email",type:"email"}],async values=>{
    await write("/accounts/"+encodeURIComponent(id)+"/contacts","POST",values);
    if(seq===detailGeneration&&listSeq===generation)await select(id);
   }));
   if(options.field)detail.append(fieldActivity(api,id));
   detail.append(make("p","Products, contracts and support integrations pending."));
  }catch(e){if(seq===detailGeneration&&listSeq===generation)detail.replaceChildren(make("p",e instanceof Error?e.message:"Unable to load customer"));}
 }
 form.addEventListener("submit",e=>{e.preventDefault();query=search.value.trim();offset=0;void load();});
 prev.addEventListener("click",()=>{offset=Math.max(0,offset-pageSize);void load();});
 next.addEventListener("click",()=>{offset+=pageSize;void load();});
 void load();
 return ()=>{removeConnectionListener();generation++;detailGeneration++;root.replaceChildren();root.classList.remove("crm-shell");};
}

/** Browser UI: mount only in an authenticated, same-origin Ruby application. */
export function mountCrm(root:HTMLElement, apiBase="/crm") {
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
 root.replaceChildren(heading,form,status,directory,prev,next,detail);
 async function api(path:string,init?:RequestInit){const response=await fetch(apiBase+path,{...init,credentials:"same-origin",headers:{"Accept":"application/json",...(init?.headers??{})}});if(!response.ok)throw new Error("Request failed ("+response.status+")");return response.json();}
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
   detail.append(make("p","Products, contracts and support integrations pending."));
  }catch(e){if(seq===detailGeneration&&listSeq===generation)detail.replaceChildren(make("p",e instanceof Error?e.message:"Unable to load customer"));}
 }
 form.addEventListener("submit",e=>{e.preventDefault();query=search.value.trim();offset=0;void load();});
 prev.addEventListener("click",()=>{offset=Math.max(0,offset-pageSize);void load();});
 next.addEventListener("click",()=>{offset+=pageSize;void load();});
 void load();
 return ()=>{generation++;detailGeneration++;root.replaceChildren();root.classList.remove("crm-shell");};
}

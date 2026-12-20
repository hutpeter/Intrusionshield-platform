import {mountCrm} from "../src/customer360-app.ts";
const root=document.getElementById("app");
if(root)mountCrm(root,"/crm",{field:true});

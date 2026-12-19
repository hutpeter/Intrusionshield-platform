import {createDemoServer} from "./server.ts";
const server=createDemoServer();
server.listen(4780,"127.0.0.1",()=>console.log("Ruby CRM local demo: http://127.0.0.1:4780 (synthetic data only)"));

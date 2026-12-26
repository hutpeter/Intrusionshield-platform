import { parseTelemetrySchema } from "./seih-profile.js";
type Obj = Record<string, unknown>;
function obj(x: unknown): Obj { if (!x || typeof x !== "object" || Array.isArray(x)) throw new Error("Expected OpenAPI object"); return x as Obj; }
function own(x: Obj, k: string): unknown { return Object.hasOwn(x,k) ? x[k] : undefined; }
const blocked = new Set(["__proto__","prototype","constructor"]);
export interface ReadOperation { path:string; status:string; responseShape:"object"|"array"; schema:string; }
/** Offline JSON import only. No remote references, requests or server URL trust. */
export function importReadOperations(text:string): {operations:ReadOperation[]; warnings:string[]} {
  if(text.length>262144) throw new Error("OpenAPI document exceeds size limit");
  const root=obj(JSON.parse(text));
  if(typeof root.openapi!=="string" || !/^3\.[01]\./.test(root.openapi)) throw new Error("OpenAPI 3.0 or 3.1 JSON required");
  const paths=obj(root.paths);
  const operations:ReadOperation[]=[]; const warnings:string[]=[];
  let expanded=0;
  function expand(value:unknown,depth:number,stack:string[]):unknown {
    if(++expanded>10000 || depth>20) throw new Error("Reference expansion limit");
    if(Array.isArray(value)) return value.map(v=>expand(v,depth+1,stack));
    if(!value || typeof value!=="object") return value;
    const node=obj(value);
    if(Object.hasOwn(node,"$ref")){
      const ref=node.$ref;
      if(typeof ref!=="string" || !ref.startsWith("#/components/schemas/") || Object.keys(node).length!==1 || stack.includes(ref)) throw new Error("Unsupported or circular reference");
      let target:unknown=root;
      for(const raw of ref.slice(2).split("/")){
        const k=raw.replace(/~1/g,"/").replace(/~0/g,"~");
        if(blocked.has(k)) throw new Error("Unsafe reference");
        target=own(obj(target),k);
      }
      return expand(target,depth+1,[...stack,ref]);
    }
    const result:Obj=Object.create(null);
    for(const [k,v] of Object.entries(node)){
      if(blocked.has(k)) throw new Error("Unsafe key");
      result[k]=expand(v,depth+1,stack);
    }
    return result;
  }
  for(const [path,item] of Object.entries(paths)){
    if(!path.startsWith("/") || path.length>512 || !item || typeof item!=="object") continue;
    const get=own(obj(item),"get"); if(!get) continue;
    try {
      const responses=obj(obj(get).responses);
      for(const [status,response] of Object.entries(responses)){
        if(!/^2\d\d$/.test(status)) continue;
        try {
          expanded=0;
          const raw=obj(obj(obj(response).content)["application/json"]).schema;
          const resolved=obj(expand(raw,0,[]));
          const responseShape=resolved.type==="array"?"array":"object";
          const schema=JSON.stringify(responseShape==="array"?resolved.items:resolved,null,2);
          parseTelemetrySchema(schema);
          operations.push({path,status,responseShape,schema});
          if(operations.length>100) throw new Error("Operation limit exceeded");
        } catch(e){warnings.push(path+" "+status+": "+(e instanceof Error?e.message:"Unsupported response"));}
      }
    } catch(e){warnings.push(path+": "+(e instanceof Error?e.message:"Unsupported operation"));}
  }
  if(operations.length>100) throw new Error("Operation limit exceeded");
  return {operations,warnings};
}

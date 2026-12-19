import sql from "mssql";
import type {SqlDriver,SqlSession} from "./sql-repository.ts";
type Params=Parameters<SqlSession["query"]>[1];
async function run<T>(request:sql.Request,statement:string,params:Params):Promise<T[]> {
 for(const [name,value] of Object.entries(params)){
  if(!/^[A-Za-z][A-Za-z0-9_]*$/.test(name)) throw new Error("Invalid parameter name");
  if(Buffer.isBuffer(value)) request.input(name,sql.VarBinary(value.length),value);
  else if(typeof value==="number"){if(!Number.isSafeInteger(value))throw new Error("Invalid numeric parameter");request.input(name,sql.BigInt,value);}
  else request.input(name,sql.NVarChar(4000),value);
 }
 return (await request.query<T>(statement)).recordset??[];
}
/** Caller owns the connected pool. Each transaction has an independent connection and request scope. */
export class MssqlDriver implements SqlDriver {
 readonly #pool:sql.ConnectionPool;
 constructor(pool:sql.ConnectionPool){this.#pool=pool;}
 async query<T>(statement:string,params:Params){return run<T>(this.#pool.request(),statement,params);}
 async serializable<T>(work:(tx:SqlSession)=>Promise<T>):Promise<T>{
  const tx=new sql.Transaction(this.#pool);
  await tx.begin(sql.ISOLATION_LEVEL.SERIALIZABLE);
  let active=true;
  const session:SqlSession={query:async<T>(statement:string,params:Params)=>{if(!active)throw new Error("Transaction closed");return run<T>(new sql.Request(tx),statement,params);}};
  try{const result=await work(session);active=false;await tx.commit();return result;}
  catch(error){active=false;try{await tx.rollback();}catch(rollbackError){throw new AggregateError([error,rollbackError],"SQL transaction failed; rollback outcome uncertain");}throw error;}
 }
}

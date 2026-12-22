import type {Session} from './client';
/** Adapter supplied by authenticated Ruby shell, not by the case application.
 * Subscribe must notify synchronously on logout, identity or tenant switch. */
export type WorkspaceIdentity={getAccessToken:()=>Promise<string|null>;subscribe:(changed:()=>void)=>()=>void;signOut:()=>void|Promise<void>};
type Profile={tenantId:string;identityId:string;tenantLabel:string;identityLabel:string;permissions:string[]};
const uuid=/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/;
async function profile(token:string,request:typeof fetch,signal?:AbortSignal):Promise<Profile>{
 const response=await request('/api/v1/privacy/workspace/session',{headers:{Authorization:'Bearer '+token,Accept:'application/json'},cache:'no-store',credentials:'same-origin',redirect:'error',signal});
 if(!response.ok)throw Error(response.status===401?'Sign in to Ruby to continue.':response.status===403?'Your account does not have access to this workspace.':'The authenticated workspace is unavailable.');
 const p=await response.json() as Profile;
 if(!p||!uuid.test(p.tenantId)||!uuid.test(p.identityId)||typeof p.tenantLabel!=='string'||typeof p.identityLabel!=='string'||!Array.isArray(p.permissions)||!p.permissions.length||!p.permissions.every(x=>typeof x==='string'&&/^(privacy|security):[a-z-]+$/.test(x)))throw Error('Invalid workspace session.');
 return p;
}
export async function authenticatedSession(identity:WorkspaceIdentity,signal:AbortSignal,request:typeof fetch=fetch):Promise<Session>{
 const initial=await identity.getAccessToken();if(!initial||signal.aborted)throw Error('Sign in to Ruby to continue.');
 const p=await profile(initial,request,signal);
 let checked=initial;
 return {identityLabel:p.identityLabel,tenantLabel:p.tenantLabel,permissions:Object.freeze([...p.permissions]),getAccessToken:async()=>{
  if(signal.aborted)return null;
  const token=await identity.getAccessToken();if(!token||signal.aborted)return null;
  if(token!==checked){const current=await profile(token,request,signal);if(current.tenantId!==p.tenantId||current.identityId!==p.identityId||signal.aborted)return null;checked=token}
  return signal.aborted?null:token;
 },signOut:()=>identity.signOut()};
}

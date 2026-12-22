import React from 'react';
import {createRoot} from 'react-dom/client';
import {App} from './app';
import type {Session} from './client';
import {authenticatedSession,type WorkspaceIdentity} from './host';
import './style.css';
declare global {interface Window {rubyWorkspaceIdentity?:WorkspaceIdentity}}
function Boundary({message}:{message:string}){return <div className="session-wall"><div className="brand-mark">R</div><h1>Ruby Privacy &amp; Incident Management</h1><p role="status">{message}</p></div>}
/** Low-level embedding for trusted hosts which already enforce the session contract. */
export function mountPrivacyPortal(element:HTMLElement,session:Session){const root=createRoot(element);root.render(<React.StrictMode><App session={session}/></React.StrictMode>);return ()=>root.unmount()}
/** Mount once in the Ruby identity shell. Invalidate reads and credential getters
 * on every identity event; remount rather than carrying case state across tenants. */
export function mountAuthenticatedPrivacyWorkspace(element:HTMLElement,identity:WorkspaceIdentity){
 const root=createRoot(element);let generation=0,controller:AbortController|undefined,disposed=false;
 function reload(){if(disposed)return;controller?.abort();controller=new AbortController();const current=controller,epoch=++generation;root.render(<Boundary message="Checking your Ruby workspace access…"/>);
 void authenticatedSession(identity,current.signal).then(session=>{if(!disposed&&!current.signal.aborted&&epoch===generation)root.render(<React.StrictMode><App key={epoch} session={session}/></React.StrictMode>)}).catch(error=>{if(!disposed&&!current.signal.aborted&&epoch===generation)root.render(<Boundary message={error instanceof Error?error.message:'The workspace is unavailable.'}/>)})}
 const unsubscribe=identity.subscribe(reload);reload();
 return ()=>{disposed=true;controller?.abort();unsubscribe();root.unmount()};
}
const target=document.getElementById('root');
if(target){
 let dispose:undefined|(()=>void);
 let bound:WorkspaceIdentity|undefined;
 function connect(){const next=window.rubyWorkspaceIdentity;if(dispose&&next===bound)return;dispose?.();bound=next;
  if(next)dispose=mountAuthenticatedPrivacyWorkspace(target!,next);
  else{const root=createRoot(target!);root.render(<Boundary message="Connect through your organization's authenticated Ruby workspace to continue."/>);dispose=()=>root.unmount()}
 }
 window.addEventListener('ruby-workspace-ready',connect);connect();
 window.addEventListener('pagehide',()=>{window.removeEventListener('ruby-workspace-ready',connect);dispose?.()},{once:true});
}

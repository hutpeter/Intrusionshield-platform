import {useEffect,useRef,useState} from 'react';
import {useAuth} from './auth/index.js';
type IdentityBridge={getAccessToken:()=>Promise<string|null>;subscribe:(fn:()=>void)=>()=>void;signOut:()=>void};
type Attach=(frame:HTMLIFrameElement,identity:IdentityBridge)=>()=>void;
const FRAME='/privacy-workspace/';
const BRIDGE='/privacy-workspace/ruby-privacy-host.js';
/** Uses the existing AuthProvider; no new login or browser token storage.
 * Only the privacy bundle served from the exact same-origin route receives it. */
export function PrivacySecurityWorkspace(){
 const {accessToken,identity,logout}=useAuth();
 const frame=useRef<HTMLIFrameElement>(null);
 const [loaded,setLoaded]=useState(0),[error,setError]=useState('');
 useEffect(()=>{
  if(!accessToken||!identity||!frame.current||!loaded)return;
  let cancelled=false,dispose:(()=>void)|undefined;
  const element=frame.current;const token=accessToken;let active=true;
  const bridge:IdentityBridge={getAccessToken:async()=>active?token:null,subscribe:()=>()=>{},signOut:()=>{active=false;logout()}};
  setError('');
  void import(/* @vite-ignore */ BRIDGE).then((m:{attachPrivacyFrame:Attach})=>{
   if(cancelled)return;
   if(typeof m.attachPrivacyFrame!=='function')throw Error('Unsupported workspace bridge');
   dispose=m.attachPrivacyFrame(element,bridge);
  }).catch(()=>{if(!cancelled)setError('Privacy workspace is unavailable. Contact your Ruby administrator.')});
  return()=>{cancelled=true;active=false;dispose?.()};
 },[accessToken,identity?.tenantId,identity?.identityId,loaded,logout]);
 if(!accessToken||!identity)return <p>Sign in to Ruby to continue.</p>;
 return <section aria-label="Ruby Privacy and Incident Management">{error&&<p role="alert">{error}</p>}<iframe ref={frame} title="Ruby Privacy and Incident Management" src={FRAME} onLoad={()=>setLoaded(n=>n+1)} referrerPolicy="no-referrer" style={{border:0,width:'100%',height:'calc(100vh - 145px)',minHeight:520,background:'#fff'}}/></section>;
}

/** Same-origin Ruby shell bridge. Tokens stay in memory and are never posted,
 * stored, appended to URLs, or exposed to a different origin. */
export function attachPrivacyFrame(frame, identity) {
 const child=frame.contentWindow;
 if(!child)throw Error('Privacy workspace frame is unavailable.');
 const target=new URL('/privacy-workspace/',window.location.origin);
 const actual=new URL(child.location.href);
 if(actual.origin!==target.origin||actual.pathname!==target.pathname||actual.search||actual.hash)throw Error('Privacy workspace origin or path mismatch.');
 let active=true;
 const listeners=new Set();
 const unsubscribe=identity.subscribe(()=>{if(active)for(const notify of [...listeners])notify()});
 const bridge={
  getAccessToken:async()=>{if(!active)return null;const token=await identity.getAccessToken();return active?token:null},
  subscribe:notify=>{if(!active)return()=>{};listeners.add(notify);return()=>listeners.delete(notify)},
  signOut:()=>{if(active)return identity.signOut()}
 };
 child.rubyWorkspaceIdentity=bridge;
 child.dispatchEvent(new child.Event('ruby-workspace-ready'));
 return ()=>{
  if(!active)return;active=false;unsubscribe();
  for(const notify of [...listeners])notify();listeners.clear();
  try{if(child.rubyWorkspaceIdentity===bridge){delete child.rubyWorkspaceIdentity;child.dispatchEvent(new child.Event('ruby-workspace-ready'))}}catch{/* frame navigated outside verified origin; credential getter remains revoked */}
 };
}

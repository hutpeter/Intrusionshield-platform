import React from 'react';
import {createRoot} from 'react-dom/client';
import {App} from './app';
import type {Session} from './client';
import './style.css';
declare global {interface Window {rubyPrivacySession?:Session}}
/** Host must provide a current token getter and sign-out handler, and unmount
 * on identity/tenant change. Credential state is never stored by this module. */
export function mountPrivacyPortal(element:HTMLElement,session:Session){const root=createRoot(element);root.render(<React.StrictMode><App session={session}/></React.StrictMode>);return ()=>root.unmount()}
const target=document.getElementById('root');
if(target){if(window.rubyPrivacySession)mountPrivacyPortal(target,window.rubyPrivacySession);else createRoot(target).render(<div className="session-wall"><div className="brand-mark">R</div><h1>Ruby Privacy &amp; Incident Management</h1><p>Connect through your organization's authenticated Ruby workspace to continue.</p></div>)}

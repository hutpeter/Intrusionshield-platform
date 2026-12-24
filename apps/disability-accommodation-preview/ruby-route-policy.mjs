// Proposed host-side Ruby workspace route-to-permission mapping. This is
// deliberately NOT wired into the synthetic server or a public endpoint.
// An authenticated Ruby host supplies verified identity and context, then
// performs object/field-level policies for the resulting target.
import {fail} from './domain.mjs';
import {resolveRubyActor} from './ruby-identity-bridge.mjs';
const staticRoutes=new Map([
 ['GET /api/cases',['case','read']],['POST /api/cases',['case','create']],
 ['GET /api/people',['directory','read']],['GET /api/specialists',['directory','read']],
 ['GET /api/work-queue',['work-queue','read']],['GET /api/audit',['audit','read']],
 ['GET /api/hris/directory',['hris','read']],['GET /api/hris/history',['hris','read']],
 ['POST /api/hris/preview',['hris','import']],['POST /api/hris/apply',['hris','import']],
 ['GET /api/reminders/rules',['reminder','read']],['PUT /api/reminders/rules',['reminder','manage']],
 ['GET /api/reminders/outbox',['reminder','read']],['POST /api/reminders/generate',['reminder','manage']],
 ['GET /api/reports/management',['report','read']],
 ['GET /api/assessments/policy',['assessment-policy','read']],['PUT /api/assessments/policy',['assessment-policy','manage']]
]);
const caseActions=new Map([
 ...['review','task','completeTask','accommodation','phase','note','restriction','absence','claim'].map(a=>[a,['case','update']]),
 ...['transition','hold','resume','accommodationStatus','phaseStatus','confirmProposalOwner'].map(a=>[a,['case','decision']]),
 ...['assign','taskAssign'].map(a=>[a,['case','assign']]),
 ['acknowledge',['case','acknowledge']],['message',['case','message']],['document',['document','create']],
 ['assessmentDraft',['assessment','create']],['assessmentEdit',['assessment','update']],
 ['completeAssessment',['assessment','decision']],['withdrawAssessment',['assessment','decision']]
]);
export function mapDamRoute(method,path,operation){
 if(typeof method!=='string'||typeof path!=='string'||path.includes('?')||path.includes('#'))fail('Invalid DAM route');
 const direct=staticRoutes.get(method+' '+path);
 if(direct)return {resource:direct[0],action:direct[1],caseId:null,recordId:null,requiresObjectPolicy:true};
 let m=path.match(/^\/api\/cases\/([A-Z0-9-]{1,64})$/);
 if(m&&method==='GET')return {resource:'case',action:'read',caseId:m[1],recordId:null,requiresObjectPolicy:true};
 if(m&&method==='PATCH'){
  const route=caseActions.get(operation);if(!route)fail('Unknown DAM mutation',403);
  return {resource:route[0],action:route[1],caseId:m[1],recordId:null,requiresObjectPolicy:true};
 }
 m=path.match(/^\/api\/cases\/([A-Z0-9-]{1,64})\/attachments(?:\/([a-f0-9-]{1,64}))?$/);
 if(m&&((method==='POST'&&!m[2])||(method==='GET'&&m[2])))return {resource:'document',action:method==='POST'?'create':'read',caseId:m[1],recordId:m[2]??null,requiresObjectPolicy:true};
 m=path.match(/^\/api\/reminders\/outbox\/([a-f0-9-]{1,64})\/review$/);
 if(m&&method==='POST')return {resource:'reminder',action:'review',caseId:null,recordId:m[1],requiresObjectPolicy:true};
 fail('DAM route is not available in the authenticated workspace',403);
}
export async function authorizeDamRequest({method,path,operation,identity,context,authorize,resolveProfile}){
 const target=mapDamRoute(method,path,operation);
 const actor=await resolveRubyActor({identity,context,resource:target.resource,action:target.action,authorize,resolveProfile});
 return {actor,target};
}

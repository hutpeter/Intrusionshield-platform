const randomUUID=()=>globalThis.crypto.randomUUID();
import { date, fail, str, demoUsers } from './domain.mjs';

export function specialistDirectory(tenant) {
  return Object.values(demoUsers).filter(u => u.tenant === tenant && u.role === 'Specialist')
    .map(({id, name}) => ({id, name}));
}
export function normalizeCase(c) {
  // Old v0.1 databases contain display names only. Do not alter historical records
  // or assign an unknown owner to a different tenant.
  if (!Object.hasOwn(c, 'ownerId')) {
    const match = specialistDirectory(c.tenant).find(s => s.name === c.owner);
    c.ownerId = match?.id ?? null;
    c.owner = match?.name ?? 'Unassigned specialist';
  }
  c.history ??= [];
  c.messages ??= [];
  c.hold ??= null;
  c.assessments ??= [];
  for (const task of c.actions) {
    if (!Object.hasOwn(task,'assigneeId')) task.assigneeId = c.ownerId;
    task.assigneeName ??= specialistDirectory(c.tenant).find(s=>s.id===task.assigneeId)?.name ?? 'Unassigned specialist';
  }
  return c;
}
export function resolveOwner(tenant, id) {
  if (id === '' || id === null) return {id: null, name:'Unassigned specialist'};
  const person = specialistDirectory(tenant).find(s=>s.id===id);
  if (!person) fail('Select a specialist in this organization', 400);
  return person;
}
export function recordHistory(c, u, kind, recordId, from, to, reason, at) {
  c.history.push({id: randomUUID(),kind,recordId:recordId??null,from:from??null,to:to??null,
    reason:str(reason,1500),actorId:u.id,actorName:u.name,at});
}
export function todayUtc() { return new Date().toISOString().slice(0,10); }
export function addDays(d, days) {
  const t = new Date(date(d)+'T00:00:00Z');
  t.setUTCDate(t.getUTCDate()+days);
  return t.toISOString().slice(0,10);
}
const daysBetween = (a,b) => Math.round((Date.parse(b)-Date.parse(a))/86400000);

// Queue contains no note bodies or decision rationale. It is deliberately for
// authorized specialists only. Holds suppress decision work, not review deadlines.
export function buildWorkQueue(cases, user, asOf=todayUtc(), policy={independentApproval:false}) {
  date(asOf);
  const horizon=addDays(asOf,7), rows=[];
  for (const c of cases.filter(c=>c.tenant===user.tenant && c.status!=='Closed')) {
    const common={caseId:c.id,employeeName:c.employeeName,department:c.department,
      caseType:c.type,owner:c.owner,ownerId:c.ownerId,priority:c.priority,held:!!c.hold};
    const push=(kind,due,itemId=null,title=null,responsibleId=c.ownerId,responsible=c.owner)=>rows.push({
      ...common,kind,due,itemId,title,responsibleId,responsible,
      daysOverdue:due&&due<asOf?daysBetween(due,asOf):0});
    if (c.review<=horizon) push(c.review<asOf?'Overdue review':'Review due',c.review);
    if (!c.ownerId) push('Unassigned intake',null);
    for (const task of c.actions.filter(t=>!t.done&&t.due<=horizon))
      push(task.due<asOf?'Overdue task':'Task due',task.due,task.id,task.visibility==='Employee'?'Shared task':'Internal task',task.assigneeId,task.assigneeName);
    if (!c.hold) {
      const decision=(kind,p,title)=>{
        if(!policy.independentApproval){push(kind,null,p.id,title);return}
        if(!p.proposedBy){push(kind,null,p.id,'Confirm legacy proposal owner');return}
        const eligible=specialistDirectory(c.tenant).filter(s=>s.id!==p.proposedBy);
        const reviewer=eligible.length===1?eligible[0]:null;
        push(kind,null,p.id,title,reviewer?.id??null,reviewer?.name??'Independent reviewer');
      };
      for (const a of c.accommodations.filter(a=>a.status==='Proposed'))
        decision('Accommodation decision',a,'Accommodation proposal');
      for (const p of c.plan.filter(p=>p.status==='Proposed'))
        decision('Return-to-work decision',p,'Return-to-work phase');
    }
    if (c.hold) push('On hold',null);
  }
  const weight={Urgent:0,High:1,Normal:2};
  rows.sort((a,b)=>b.daysOverdue-a.daysOverdue || (weight[a.priority]??3)-(weight[b.priority]??3)
    || (a.due??'9999-12-31').localeCompare(b.due??'9999-12-31') || a.caseId.localeCompare(b.caseId));
  return {asOf,horizon,rows};
}

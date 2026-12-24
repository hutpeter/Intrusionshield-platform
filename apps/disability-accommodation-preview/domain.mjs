export const types=['Short-term disability','Long-term disability','Workplace accommodation','Workplace injury','Leave / absence'];
export const states=['Intake','Assessment','Planning','Active','Monitoring','Closed'];
export const edges={Intake:['Assessment'],Assessment:['Planning'],Planning:['Active','Assessment'],Active:['Monitoring','Planning'],Monitoring:['Closed','Planning'],Closed:['Assessment']};
export const priorities=['Normal','High','Urgent'];
export const demoUsers={
  specialist:{id:'s1',name:'Morgan Ellis',tenant:'north',role:'Specialist'},
  specialist2:{id:'s3',name:'Jamie Park',tenant:'north',role:'Specialist'},
  manager:{id:'m1',name:'Taylor Chen',tenant:'north',role:'Manager',department:'Operations'},
  employee:{id:'e1',name:'Alex Rivera',tenant:'north',role:'Employee'},
  auditor:{id:'a1',name:'Case Auditor',tenant:'north',role:'Auditor'},
  other:{id:'s2',name:'Other tenant specialist',tenant:'south',role:'Specialist'}
};
export const people=[
 {id:'e1',name:'Alex Rivera',department:'Operations',site:'Central campus',tenant:'north'},
 {id:'e2',name:'Jordan Patel',department:'Student Services',site:'Central campus',tenant:'north'},
 {id:'e3',name:'Sam Watson',department:'Operations',site:'North campus',tenant:'north'},
 {id:'e4',name:'Casey Lee',department:'Facilities',site:'North campus',tenant:'north'},
 {id:'e5',name:'Riley Brooks',department:'Finance',site:'Central campus',tenant:'north'},
 {id:'e6',name:'Avery Kim',department:'Operations',site:'South campus',tenant:'south'}];
export function fail(message,status=400){throw Object.assign(new Error(message),{status})}
export function str(v,n=200,required=true){if(typeof v!=='string'||v.length>n||required&&!v.trim())fail('Invalid or missing text field');return v.trim()}
export function date(v,required=true){if(!v&&!required)return '';if(typeof v!=='string'||!/^\d{4}-\d{2}-\d{2}$/.test(v)||!Number.isFinite(Date.parse(v))||new Date(v+'T00:00:00Z').toISOString().slice(0,10)!==v)fail('Invalid date (YYYY-MM-DD)');return v}
export function choice(v,values){if(!values.includes(v))fail('Invalid selection');return v}
export function canSee(u,c){return u.tenant===c.tenant&&(u.role==='Specialist'||u.role==='Auditor'||u.role==='Employee'&&c.employeeId===u.id||u.role==='Manager'&&c.department===u.department)}
export function project(u,c){
 if(!canSee(u,c))return null;
 if(u.role==='Specialist')return structuredClone(c);
 const {id,employeeName,employeeId,department,site,type,status,priority,opened,review,owner,actions,plan,accommodations,version,messages=[],hold}=c;
 if(u.role==='Auditor')return {id,department,site,type,status,priority,opened,review,version};
 if(u.role==='Manager')return {id,employeeName,employeeId,department,site,status,review,owner,version,accommodations:accommodations.filter(a=>a.status==='Approved'||a.status==='Implemented').map(({title,start,end,status})=>({title,start,end,status})),plan:plan.filter(p=>p.status==='Approved'||p.status==='Completed').map(({start,end,percent,status})=>({start,end,percent,status}))};
 return {id,employeeName,employeeId,department,site,type,status,priority,opened,review,owner,version,onHold:!!hold,
  accommodations:accommodations.map(({id,title,start,end,status,acknowledgement})=>({id,title,start,end,status,acknowledgedAt:acknowledgement?.at??null})),
  plan:plan.map(({id,start,end,percent,status,acknowledgement})=>({id,start,end,percent,status,acknowledgedAt:acknowledgement?.at??null})),
  actions:actions.filter(a=>a.visibility==='Employee').map(({title,due,done})=>({title,due,done})),
  messages:messages.filter(m=>m.visibility==='Employee').map(({id,text,authorName,at})=>({id,text,authorName,at}))};
}
export function transition(c,to){
 if(!edges[c.status]?.includes(to))fail('Invalid state transition',409);
 if(to==='Active'&&!(c.accommodations.some(x=>['Approved','Implemented'].includes(x.status))||c.plan.some(x=>['Approved','Completed'].includes(x.status))))fail('Approve an accommodation or return-to-work phase before activating',409);
 if(to==='Closed'&&((c.assessments??[]).some(x=>x.status==='Draft')||c.actions.some(x=>!x.done)||c.accommodations.some(x=>['Proposed','Approved'].includes(x.status))||c.plan.some(x=>['Proposed','Approved'].includes(x.status))))fail('Resolve draft assessments, open tasks, accommodations and return-to-work phases before closure',409);
 c.status=to;
}

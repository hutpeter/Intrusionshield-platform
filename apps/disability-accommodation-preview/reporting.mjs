import {date,fail,states,types} from './domain.mjs';
import {addDays,todayUtc} from './operations.mjs';
const days=(a,b)=>Math.round((Date.parse(b)-Date.parse(a))/86400000);
const median=values=>{const sorted=[...values].sort((a,b)=>a-b);const m=Math.floor(sorted.length/2);return !sorted.length?null:sorted.length%2?sorted[m]:(sorted[m-1]+sorted[m])/2};
export function managementReport(cases,asOf=todayUtc()){
 date(asOf);
 // Snapshot of current state; asOf is a date for aging/due calculations,
 // never a reconstruction of historical case state.
 const rows=cases.filter(c=>c.opened<=asOf),open=rows.filter(c=>c.status!=='Closed');
 const due=open.filter(c=>c.review<asOf).length,upcoming=open.filter(c=>c.review>=asOf&&c.review<=addDays(asOf,7)).length;
 const tasks=open.flatMap(c=>c.actions.filter(t=>!t.done));
 const plans=rows.flatMap(c=>c.plan),accommodations=rows.flatMap(c=>c.accommodations);
 const groupCount=(labels,fn)=>labels.map(label=>({label,count:fn(label)}));
 const departments=new Map();
 for(const c of rows) departments.set(c.department,(departments.get(c.department)??0)+1);
 // Do not expose department cells where a group falls below threshold;
 // suppress the whole breakdown to avoid complement/differencing within it.
 const departmentSafe=departments.size>=2&&[...departments.values()].every(n=>n>=3);
 const aging=open.map(c=>Math.max(0,days(c.opened,asOf)));
 return {asOf,method:'Current case snapshot, calendar-day aging and due calculations',
  totals:{cases:rows.length,open:open.length,closed:rows.length-open.length,held:open.filter(c=>c.hold).length,unassigned:open.filter(c=>!c.ownerId).length,
   overdueReviews:due,reviewDueWithin7Days:upcoming,openTasks:tasks.length,overdueTasks:tasks.filter(t=>t.due<asOf).length,medianOpenAgeDays:median(aging),
   proposedAccommodations:accommodations.filter(x=>x.status==='Proposed').length,approvedOrImplementedAccommodations:accommodations.filter(x=>['Approved','Implemented'].includes(x.status)).length,
   proposedPhases:plans.filter(x=>x.status==='Proposed').length,completedPhases:plans.filter(x=>x.status==='Completed').length},
  byStage:groupCount(states,s=>rows.filter(c=>c.status===s).length),
  byType:groupCount(types,s=>rows.filter(c=>c.type===s).length),
  aging:[{label:'0–30 days',count:aging.filter(n=>n<=30).length},{label:'31–60 days',count:aging.filter(n=>n>30&&n<=60).length},{label:'61+ days',count:aging.filter(n=>n>60).length}],
  departmentBreakdown:departmentSafe?[...departments].sort(([a],[b])=>a.localeCompare(b)).map(([label,count])=>({label,count})):null,
  departmentSuppression:departmentSafe?null:'Department breakdown withheld: at least two departments with at least three cases each are required.'
 };
}

import {parseHrisCsv} from './hris-client.js';
const $=s=>document.querySelector(s), app=$('#app'), modal=$('#modal');
const esc=v=>String(v??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const types=['Short-term disability','Long-term disability','Workplace accommodation','Workplace injury','Leave / absence'], states=['Intake','Assessment','Planning','Active','Monitoring','Closed'], priorities=['Normal','High','Urgent'];
const edges={Intake:['Assessment'],Assessment:['Planning'],Planning:['Active','Assessment'],Active:['Monitoring','Planning'],Monitoring:['Closed','Planning'],Closed:['Assessment']};
let user=null,cases=[],people=[],staff=[],page='dashboard',selected=null,filter='',statusFilter='',toastTimer,queueFilter='all',queueKind='all',queueData=null,hrisPreviewResult=null,hrisRecords=null,hrisReceipt=null,reminderRules=null,reminderFilter='all',reminderReceipt=null,assessmentPolicy=null;
const now=()=>new Date().toISOString().slice(0,10);
const showDate=d=>d?new Date(d.slice(0,10)+'T00:00:00Z').toLocaleDateString('en-CA',{month:'short',day:'numeric',year:'numeric',timeZone:'UTC'}):'—';
function toast(t){$('#toast').textContent=t;clearTimeout(toastTimer);toastTimer=setTimeout(()=>$('#toast').textContent='',4200)}
async function api(path,method='GET',data){const r=await fetch('/api/'+path,{method,headers:data?{'Content-Type':'application/json'}:{},body:data?JSON.stringify(data):undefined});const o=await r.json();if(!r.ok)throw new Error(o.error||'Request failed');return o}
const pill=(s)=>'<span class="pill '+(s==='High'||s==='Urgent'||s==='Escalation'?'red':s==='Active'||s==='Approved'||s==='Implemented'||s==='Completed'||s==='Closed'||s==='Reviewed'||s==='Create'?'green':s==='Planning'||s==='Assessment'||s==='Proposed'||s==='Update'||s==='Pending review'||s==='On hold'?'amber':'blue')+'">'+esc(s)+'</span>';
const btn=(label,action,cls='small')=>'<button type="button" class="'+cls+'" data-action="'+esc(action)+'">'+esc(label)+'</button>';
const card=(name,content,action='')=>'<section class="card"><div class="cardhead"><h2>'+esc(name)+'</h2>'+action+'</div>'+content+'</section>';
const empty=s=>'<div class="empty">'+esc(s)+'</div>';
const specialist=()=>user.role==='Specialist';
const makeRow=(title,sub,extra='')=>'<div class="record"><div class="recordrow"><div><strong>'+esc(title)+'</strong><small class="muted">'+esc(sub)+'</small></div><div class="actions">'+extra+'</div></div></div>';
function login(){app.innerHTML='<div class="login"><section class="card"><div class="mark">R</div><h1>Ruby Disability &amp; Accommodation</h1><p class="muted">Choose a fictional persona to explore the local demonstration. Do not enter real employee or medical information.</p>'+Object.entries({specialist:['Disability specialist','Morgan Ellis · full case workbench'],specialist2:['Second disability specialist','Jamie Park · assigned work queue'],manager:['Department manager','Approved work arrangements only'],employee:['Employee','Own requests and plans only'],auditor:['Auditor','De-identified case register and audit events'],other:['Other tenant specialist','Separate organizational dataset']}).map(([k,[t,d]])=>'<button data-action="login:'+k+'"><div><strong>'+t+'</strong><small>'+d+'</small></div>›</button>').join('')+'</section></div>'}
async function refresh(){cases=await api('cases');people=specialist()?await api('people'):[];staff=specialist()?await api('specialists'):[];assessmentPolicy=specialist()?await api('assessments/policy'):null}
function nav(){const tabs=[['dashboard','▦','Overview'],['cases','▤',user.role==='Employee'?'My requests':'Case register'],...(specialist()?[['queue','☷','Work queue'],['hris','♙','HRIS directory'],['reminders','◉','Reminders'],['policy','⚙','Assessment policy']]:[]),...(specialist()||user.role==='Auditor'?[['reports','▥','Reports'],['audit','◷','Audit log']]:[])];return tabs.map(([id,icon,label])=>'<button class="'+(page===id||page==='detail'&&id==='cases'?'active':'')+'" data-action="nav:'+id+'"><span aria-hidden="true">'+icon+'</span>'+label+'</button>').join('')}
function shell(body){app.innerHTML='<div class="layout"><aside class="sidebar"><div class="brand"><div class="mark">R</div><div><strong>ruby</strong><small>Disability &amp; Accommodation</small></div></div><nav class="nav" aria-label="Main navigation">'+nav()+'</nav><div class="side-bottom"><strong>'+esc(user.name)+'</strong>'+esc(user.role)+' workspace</div></aside><main class="main"><header class="topbar"><div class="context">'+esc(user.tenant==='north'?'North Education Group':'South Services Group')+' / People Services</div><div class="actions">'+pill(user.role)+btn('Switch persona','logout')+'</div></header><div class="demo">Synthetic demonstration only — no real employee or medical data. Role switching is not production authentication.</div><div class="content">'+body+'</div></main></div>'}
const head=(title,subtitle,action='')=>'<div class="head"><div><h1>'+esc(title)+'</h1><p>'+esc(subtitle)+'</p></div>'+action+'</div>';
function table(items,filters=false){return '<section class="card tablecard"><div class="tablehead"><h2>'+ (filters?'Case register':'Recent cases')+'</h2>'+ (filters?'<div class="filters"><input aria-label="Search cases" id="search" type="search" placeholder="Search cases…" value="'+esc(filter)+'"><select id="status-filter" aria-label="Filter by status"><option value="">All statuses</option>'+states.map(s=>'<option '+(statusFilter===s?'selected':'')+'>'+s+'</option>').join('')+'</select></div>':btn('View all','nav:cases'))+'</div><div class="tablewrap"><table><thead><tr><th>Case ID</th><th>'+ (user.role==='Auditor'?'Department':'Employee')+'</th><th>Case type</th><th>Status</th><th>Review date</th></tr></thead><tbody id="case-rows">'+rows(items)+'</tbody></table></div></section>'}
function rows(items){return items.length?items.map(c=>'<tr><td><button class="link" data-action="open:'+esc(c.id)+'">'+esc(c.id)+'</button></td><td><div class="case-name">'+esc(c.employeeName??c.department)+'</div><div class="muted">'+esc(c.employeeName?c.department:c.site)+'</div></td><td>'+esc(c.type??'Restricted')+'</td><td>'+pill(c.status)+'</td><td>'+esc(showDate(c.review))+'</td></tr>').join(''):'<tr><td colspan="5" class="empty">No cases found.</td></tr>'}
function filtered(){return cases.filter(c=>(!statusFilter||c.status===statusFilter)&&[c.id,c.employeeName,c.department,c.type,c.status].join(' ').toLowerCase().includes(filter.toLowerCase()))}
function dashboard(){const active=cases.filter(c=>c.status!=='Closed'),due=active.filter(c=>c.review<=new Date(Date.now()+7*86400000).toISOString().slice(0,10)),high=active.filter(c=>['High','Urgent'].includes(c.priority));const stats=[['Open cases',active.length,'Across your authorized cases'],['Review due within 7 days',due.length,'Includes overdue reviews'],['In planning or active',active.filter(c=>['Planning','Active'].includes(c.status)).length,'Plans in progress'],['Closed cases',cases.length-active.length,'Completed workflow']];shell(head('Overview','Monitor disability, accommodation and return-to-work activity.',canCreate()?btn('+ New case','new','primary'):'')+'<div class="grid">'+stats.map(([t,n,d])=>'<section class="card stat"><div class="muted">'+t+'</div><div class="num">'+n+'</div><small>'+d+'</small></section>').join('')+'</div><div class="split">'+card('Cases by status',states.map(s=>{const n=cases.filter(c=>c.status===s).length;return '<div class="barrow"><span>'+s+'</span><progress class="track" max="'+Math.max(cases.length,1)+'" value="'+n+'" aria-label="'+s+'"></progress><strong>'+n+'</strong></div>'}).join(''))+card('Upcoming reviews',active.sort((a,b)=>a.review.localeCompare(b.review)).slice(0,5).map(c=>'<div class="review"><div class="datebox">'+esc(showDate(c.review).split(',')[0])+'</div><button class="grow" data-action="open:'+esc(c.id)+'"><strong>'+esc(c.employeeName??c.id)+'</strong><div class="muted">'+esc(c.type??c.department)+'</div></button>'+pill(c.priority??c.status)+'</div>').join('')||empty('No upcoming reviews'))+'</div>'+table(cases.slice(0,8)))}
const canCreate=()=>specialist()||user.role==='Employee';
function ownerOptions(){return [['','Unassigned specialist'],...staff.map(s=>[s.id,s.name])]}
function queueRows(){
 const rows=queueData.rows.filter(r=>(queueFilter==='all'||queueFilter==='mine'&&r.responsibleId===user.id||queueFilter==='unassigned'&&!r.responsibleId)&&(queueKind==='all'||r.kind===queueKind));
 return rows.length?rows.map(r=>'<tr><td>'+btn(r.caseId,'open:'+r.caseId,'link')+'<div class="muted">'+esc(r.employeeName)+'</div></td><td>'+esc(r.kind)+(r.held?' '+pill('On hold'):'')+'</td><td>'+esc(r.responsible??'Unassigned specialist')+'</td><td>'+pill(r.priority)+'</td><td>'+esc(showDate(r.due))+'</td><td>'+ (r.daysOverdue?'<span class="pill red">'+r.daysOverdue+' days</span>':'—')+'</td></tr>').join(''):'<tr><td colspan="6" class="empty">No work items match the filters.</td></tr>'
}
async function queue(){
 queueData=await api('work-queue');const all=queueData.rows;
 const counters=[['Overdue',all.filter(x=>x.daysOverdue>0).length,'Review / task dates'],['Assigned to me',all.filter(x=>x.responsibleId===user.id).length,'Current specialist'],['Unassigned',all.filter(x=>!x.responsibleId).length,'Needs an owner'],['Decisions pending',all.filter(x=>x.kind.endsWith('decision')).length,'Proposals awaiting decision']];
 const kinds=[...new Set(all.map(r=>r.kind))];
 shell(head('Work queue','Prioritized review, task and decision obligations. Reviews due through '+showDate(queueData.horizon)+'.',btn('Refresh','nav:queue','secondary'))+'<div class="grid">'+counters.map(([label,n,description])=>'<section class="card stat"><div class="muted">'+esc(label)+'</div><div class="num">'+n+'</div><small>'+esc(description)+'</small></section>').join('')+'</div><section class="card tablecard"><div class="tablehead"><h2>Open work items</h2><div class="filters"><select id="queue-owner" aria-label="Work assignment"><option value="all">All work</option><option value="mine" '+(queueFilter==='mine'?'selected':'')+'>Assigned to me</option><option value="unassigned" '+(queueFilter==='unassigned'?'selected':'')+'>Unassigned</option></select><select id="queue-kind" aria-label="Work item type"><option value="all">All types</option>'+kinds.map(k=>'<option '+(k===queueKind?'selected':'')+'>'+esc(k)+'</option>').join('')+'</select></div></div><div class="tablewrap"><table><thead><tr><th>Case / employee</th><th>Work item</th><th>Responsible specialist</th><th>Priority</th><th>Due</th><th>Overdue</th></tr></thead><tbody id="queue-rows">'+queueRows()+'</tbody></table></div></section>');
}
function summaryCards(cards){return '<div class="grid">'+cards.map(([label,n,description])=>'<section class="card stat"><div class="muted">'+esc(label)+'</div><div class="num">'+esc(n??'—')+'</div><small>'+esc(description)+'</small></section>').join('')+'</div>'}
const dataTable=(title,headers,rows,actions='')=>'<section class="card tablecard"><div class="tablehead"><h2>'+esc(title)+'</h2>'+actions+'</div><div class="tablewrap"><table><thead><tr>'+headers.map(h=>'<th>'+esc(h)+'</th>').join('')+'</tr></thead><tbody>'+(rows.length?rows.map(cells=>'<tr>'+cells.map(cell=>'<td>'+cell+'</td>').join('')+'</tr>').join(''):'<tr><td colspan="'+headers.length+'" class="empty">No records yet.</td></tr>')+'</tbody></table></div></section>';
const sampleCsv='externalId,name,department,site,status\nEMP-0002,Jordan Patel,Student Services,Central campus,Active\nEMP-0007,Robin Taylor,Facilities,Central campus,Active';
async function hrisView(){
 const [directory,history]=await Promise.all([api('hris/directory'),api('hris/history')]);
 const r=hrisPreviewResult, receipt=hrisReceipt;
 const preview=r?card('Import preview','<p class="muted">No employee records are changed until the reviewed batch is applied. Directory revision '+esc(r.revision)+'.</p>'+summaryCards([['Create',r.counts.create,'New employee IDs'],['Update',r.counts.update,'Changed profiles'],['Unchanged',r.counts.unchanged,'No record change'],['Errors',r.errors.length,'Must be resolved']])+ (r.errors.length?dataTable('Validation issues',['Employee row','Field','Issue'],r.errors.map(e=>[esc(e.row),esc(e.field),esc(e.message)])):'')+
 dataTable('Reconciliation preview',['External ID','Action','Changed fields'],r.changes.map(x=>[esc(x.externalId),pill(x.action),esc(x.changedFields.join(', ')||'None')]))+
 '<div class="actions record">'+btn('Discard preview','hrisDiscard')+(r.digest?btn('Apply reviewed import','hrisApply','primary'):'')+'</div>'):'';
 const receiptBanner=receipt?card('Last import','<p>'+esc(receipt.counts.create)+' created, '+esc(receipt.counts.update)+' updated, '+esc(receipt.counts.unchanged)+' unchanged. '+esc(receipt.casesUpdated)+' linked case references refreshed. Directory revision '+esc(receipt.revision)+'.'+(receipt.replayed?' Replayed existing receipt; no duplicate writes.':'')+'</p>'):'';
 shell(head('HRIS directory','Maintain fictional employee identities and reconcile changes before case intake.',btn('Preview CSV import','hrisPreview','primary'))+
 summaryCards([['Employees',directory.rows.length,'Tenant-scoped directory'],['Active',directory.rows.filter(e=>e.status==='Active').length,'Eligible for new intake'],['Inactive',directory.rows.filter(e=>e.status==='Inactive').length,'Existing cases retained'],['Revision',directory.revision,'Import concurrency control']])+
 '<div class="stack">'+receiptBanner+preview+dataTable('Employee directory',['External ID','Employee','Department','Site','Status'],directory.rows.map(e=>[esc(e.externalId),esc(e.name),esc(e.department),esc(e.site),pill(e.status)]))+
 dataTable('Recent import receipts',['Applied','Created','Updated','Unchanged','Cases refreshed','Revision'],history.map(h=>[esc(showDate(h.appliedAt)),esc(h.counts.create),esc(h.counts.update),esc(h.counts.unchanged),esc(h.casesUpdated),esc(h.revision)]))+'</div>');
}
function importForm(){
 form('Preview HRIS CSV','<p class="muted">Synthetic records only. Import matches external ID within this tenant; absent rows are not deleted. Paste the canonical five-column CSV.</p>'+field('csv','Employee CSV','textarea',sampleCsv),async b=>{
  const records=parseHrisCsv(b.csv);hrisPreviewResult=await api('hris/preview','POST',{records});hrisRecords=records;hrisReceipt=null;await hrisView();
 },'Preview ready; no data changed');
}
function applyImport(){
 if(!hrisPreviewResult?.digest||!hrisRecords)throw new Error('Preview a valid import first');
 form('Confirm employee import','<p>Apply the '+esc(hrisPreviewResult.counts.create)+' new and '+esc(hrisPreviewResult.counts.update)+' changed synthetic employee records? Linked case reference fields will be refreshed, without altering protected case notes or decisions.</p>',async()=>{
  hrisReceipt=await api('hris/apply','POST',{records:hrisRecords,revision:hrisPreviewResult.revision,digest:hrisPreviewResult.digest});hrisRecords=hrisPreviewResult=null;await refresh();await hrisView();
 },'Employee import applied');
}
let outbox=[];
function outboxRows(){
 const shown=outbox.filter(x=>reminderFilter==='all'||x.status===reminderFilter);
 return shown.length?shown.map(x=>'<tr><td>'+btn(x.caseId,'open:'+x.caseId,'link')+'</td><td>'+esc(x.kind)+'</td><td>'+pill(x.stage)+'</td><td>'+esc(showDate(x.due))+'</td><td>'+esc(staff.find(s=>s.id===x.ownerId)?.name??'Unassigned queue')+'</td><td>'+pill(x.status)+'</td><td>'+(x.status==='Pending review'?btn('Mark reviewed','reminderReview:'+x.id):'—')+'</td></tr>').join(''):'<tr><td colspan="7" class="empty">No matching reminders. Generate the local outbox first.</td></tr>';
}
async function remindersView(){
 const [rules,rows]=await Promise.all([api('reminders/rules'),api('reminders/outbox')]);reminderRules=rules;outbox=rows;
 const receipt=reminderReceipt?'<p class="muted">Last generation: '+esc(reminderReceipt.added)+' added, '+esc(reminderReceipt.reactivated)+' reactivated, '+esc(reminderReceipt.superseded)+' superseded. '+esc(reminderReceipt.eligible)+' eligible obligations.</p>':'';
 const summary=summaryCards([['Pending review',rows.filter(x=>x.status==='Pending review').length,'Local review queue'],['Escalations pending',rows.filter(x=>x.status==='Pending review'&&x.stage==='Escalation').length,'Past escalation threshold'],['Reviewed',rows.filter(x=>x.status==='Reviewed').length,'Acknowledged internally'],['Superseded',rows.filter(x=>x.status==='Superseded').length,'No longer current']]);
 const settings=card('Reminder policy','<div class="meta-grid">'+[['Case review reminders',rules.reviewsEnabled?'Enabled':'Disabled'],['Task reminders',rules.tasksEnabled?'Enabled':'Disabled'],['Review lead time',rules.reviewLeadDays+' calendar days'],['Task lead time',rules.taskLeadDays+' calendar days'],['Escalation threshold',rules.escalationDays+' days overdue'],['Policy version',rules.version]].map(([k,v])=>'<div><span class="muted">'+esc(k)+'</span><strong>'+esc(v)+'</strong></div>').join('')+'</div><p class="muted record">The outbox is generated on demand and contains case references only. No email or external notification is sent.</p>'+receipt,btn('Edit policy','reminderPolicy'));
 shell(head('Reminders and escalation','Review local reminders and escalation items based on configurable case and task deadlines.',btn('Generate outbox','reminderGenerate','primary'))+summary+'<div class="stack">'+settings+'<section class="card tablecard"><div class="tablehead"><h2>Notification outbox</h2><div class="filters"><select id="reminder-filter" aria-label="Outbox status">'+[['all','All statuses'],['Pending review','Pending review'],['Reviewed','Reviewed'],['Superseded','Superseded']].map(([v,t])=>'<option value="'+esc(v)+'" '+(reminderFilter===v?'selected':'')+'>'+esc(t)+'</option>').join('')+'</select></div></div><div class="tablewrap"><table><thead><tr><th>Case</th><th>Obligation</th><th>Stage</th><th>Due</th><th>Assigned to</th><th>Status</th><th>Action</th></tr></thead><tbody id="outbox-rows">'+outboxRows()+'</tbody></table></div></section></div>');
}
function reminderPolicyForm(){
 const r=reminderRules;
 const days=(name,label,value,min)=>'<label>'+esc(label)+'<input type="number" name="'+name+'" min="'+min+'" max="30" step="1" value="'+esc(value)+'" required></label>';
 const switches=[['true','Enabled'],['false','Disabled']];
 form('Edit reminder policy',field('reviewsEnabled','Case review reminders','text',String(r.reviewsEnabled),switches)+field('tasksEnabled','Task reminders','text',String(r.tasksEnabled),switches)+days('reviewLeadDays','Review lead time (calendar days)',r.reviewLeadDays,0)+days('taskLeadDays','Task lead time (calendar days)',r.taskLeadDays,0)+days('escalationDays','Escalate after overdue days',r.escalationDays,1),async b=>{
  await api('reminders/rules','PUT',{version:r.version,reviewsEnabled:b.reviewsEnabled==='true',tasksEnabled:b.tasksEnabled==='true',reviewLeadDays:Number(b.reviewLeadDays),taskLeadDays:Number(b.taskLeadDays),escalationDays:Number(b.escalationDays)});await remindersView()
 });
}
function reminderGenerateForm(){form('Generate reminder outbox','<p class="muted">Calculate eligible obligations using a synthetic evaluation date. Repeated generation does not duplicate current or reviewed entries.</p>'+field('asOf','Evaluation date','date',now()),async b=>{reminderReceipt=await api('reminders/generate','POST',b);await remindersView()},'Local outbox updated')}
function reminderReviewForm(id){form('Review reminder','<p>Mark this reminder as internally reviewed. This does not send a notification or close an obligation.</p>',async()=>{await api('reminders/outbox/'+id+'/review','POST',{});await remindersView()},'Reminder marked reviewed')}
function reportBars(data){
 const max=Math.max(1,...data.map(x=>x.count));
 return data.map(x=>'<div class="barrow report-bar"><span>'+esc(x.label)+'</span><progress class="track" max="'+max+'" value="'+x.count+'" aria-label="'+esc(x.label)+'"></progress><strong>'+x.count+'</strong></div>').join('');
}
async function reportsView(){
 const r=await api('reports/management'),t=r.totals;
 shell(head('Management reporting','Current case snapshot. Aging and overdue calculations use '+showDate(r.asOf)+'.',btn('Refresh','nav:reports','secondary'))+
 summaryCards([['Open cases',t.open,t.closed+' closed'],['Overdue reviews',t.overdueReviews,t.reviewDueWithin7Days+' due within 7 days'],['Overdue tasks',t.overdueTasks,t.openTasks+' open tasks'],['Median open case age',t.medianOpenAgeDays,'Calendar days']])+
 '<div class="split">'+card('Cases by stage',reportBars(r.byStage))+card('Cases by type',reportBars(r.byType))+'</div><div class="split">'+card('Open case aging',reportBars(r.aging))+card('Accommodation and return-to-work outcomes','<div class="meta-grid">'+[['Proposed accommodations',t.proposedAccommodations],['Approved or implemented',t.approvedOrImplementedAccommodations],['Proposed phases',t.proposedPhases],['Completed phases',t.completedPhases],['Cases on hold',t.held],['Unassigned open cases',t.unassigned]].map(([k,v])=>'<div><span class="muted">'+esc(k)+'</span><strong>'+v+'</strong></div>').join('')+'</div>')+'</div>'+
 card('Department breakdown',r.departmentBreakdown?reportBars(r.departmentBreakdown):'<p class="muted">'+esc(r.departmentSuppression)+'</p>')+'<p class="muted record">Synthetic aggregate demonstration. Historical trend reconstruction, disclosure review and production reporting safeguards are not implemented.</p>');
}
function register(){shell(head(user.role==='Employee'?'My requests':'Case register','Search and review the cases visible to your role.',canCreate()?btn('+ New case','new','primary'):'')+table(filtered(),true))}
function records(arr,render){return arr?.length?arr.map(render).join(''):empty('No records yet')}
function actionsFor(proposal,opts,action,kind){
 if(!specialist()||selected.status==='Closed'||selected.hold)return '';
 return (opts[proposal.status]??[]).map(s=>{
  if(s==='Approved'){
   if(assessmentPolicy?.requireAssessment&&!selected.assessments?.some(a=>a.status==='Completed'))return pill('Assessment required');
   if(assessmentPolicy?.independentApproval&&!proposal.proposedBy)return btn('Confirm proposal owner','confirmProposalOwner:'+kind+':'+proposal.id);
   if(assessmentPolicy?.independentApproval&&proposal.proposedBy===user.id)return pill('Independent reviewer required');
  }
  return btn(s,action+':'+proposal.id+':'+s);
 }).join('')
}
const assessmentFields=[['essentialDuties','Essential duties and work demands'],['functionalBarriers','Functional barriers and restrictions'],['employeeInput','Employee consultation summary'],['optionsConsidered','Accommodation options considered'],['recommendedAdjustment','Proposed work adjustment'],['reviewCriteria','Review and outcome criteria']];
function assessmentCard(c,edit){
 const drafts=c.assessments??[],current=drafts.find(a=>a.status==='Completed');
 const gate=assessmentPolicy?.requireAssessment?'<p class="muted">Completed assessment required before planning or approval.</p>':'<p class="muted">Structured assessment is optional under current policy.</p>';
 const contents=records([...drafts].reverse(),a=>{
  const actions=a.status==='Draft'&&edit?btn('Edit draft','assessmentEdit:'+a.id)+(c.hold?'':btn('Complete','completeAssessment:'+a.id))+btn('Withdraw','withdrawAssessment:'+a.id):'';
  return '<div class="record"><div class="recordrow"><div><strong>Assessment revision '+esc(a.revision)+'</strong><small class="muted">'+esc(showDate(a.assessedOn))+' · Review '+esc(showDate(a.reviewOn))+' · '+esc(a.createdByName)+'</small></div><div class="actions">'+pill(a.status)+actions+'</div></div><details class="assessment-detail"><summary>View assessment sections</summary><div class="assessment-sections">'+assessmentFields.map(([k,v])=>'<div><span class="muted">'+esc(v)+'</span><p>'+esc(a[k]||'Not recorded')+'</p></div>').join('')+(a.completedAt?'<div><span class="muted">Completed by</span><p>'+esc(a.completedByName)+' — '+esc(showDate(a.completedAt))+'</p></div>':'')+'</div></details></div>';
 });
 return card('Structured accommodation assessment',gate+(current?'<p class="muted">Current completed revision '+esc(current.revision)+'.</p>':'')+contents,edit&&!drafts.some(a=>a.status==='Draft')?btn('+ New draft','assessmentDraft'):'');
}
async function assessmentPolicyView(){
 const r=await api('assessments/policy');assessmentPolicy=r;
 shell(head('Assessment and approval policy','Configure human-review gates for this synthetic tenant.',btn('Edit policy','editAssessmentPolicy','primary'))+
 card('Current policy','<div class="meta-grid">'+[['Structured assessment before planning and approval',r.requireAssessment?'Required':'Optional'],['Independent specialist approval',r.independentApproval?'Required':'Optional'],['Policy version',r.version]].map(([k,v])=>'<div><span class="muted">'+esc(k)+'</span><strong>'+esc(v)+'</strong></div>').join('')+'</div><div class="record"><p>Independent approval requires a specialist other than the proposal author. A legacy proposal with no known author must first be claimed by a specialist with a reason.</p><p class="muted">No algorithm determines disability eligibility or employment outcomes. Existing completed decisions are retained.</p></div>'));
}
function assessmentPolicyForm(){
 const p=assessmentPolicy,options=[['true','Required'],['false','Optional']];
 form('Edit assessment policy',field('requireAssessment','Structured assessment gate','text',String(p.requireAssessment),options)+field('independentApproval','Independent specialist approval','text',String(p.independentApproval),options),async b=>{
  assessmentPolicy=await api('assessments/policy','PUT',{version:p.version,requireAssessment:b.requireAssessment==='true',independentApproval:b.independentApproval==='true'});await assessmentPolicyView()
 });
}
function assessmentForm(id){
 const draft=id?selected.assessments.find(a=>a.id===id):null,d=now();
 const body='<p class="muted">Use fictional functional evidence only. No diagnoses or real employee information. Drafts may be incomplete; completion requires all sections.</p>'+field('assessedOn','Assessment date','date',draft?.assessedOn??(d<selected.opened?selected.opened:d))+field('reviewOn','Assessment review date','date',draft?.reviewOn??(d>selected.review?d:selected.review))+assessmentFields.map(([k,v])=>field(k,v,'textarea',draft?.[k]??'',null,false)).join('');
 form(draft?'Edit assessment draft':'New structured assessment',body,b=>mutate(draft?'assessmentEdit':'assessmentDraft',{...b,...(id?{id}:{})}));
}
function uploadFixtureForm(){
 const c=selected;
 form('Attach synthetic text fixture','<p class="muted">Upload only a fictional UTF-8 .txt fixture (maximum 12 KiB). The first line must be SYNTHETIC DEMO. Do not upload medical records. This local vault validates fixture format, not malware or production DMS security.</p>'+field('title','Document title')+field('classification','Classification','text','Restricted medical',['Restricted medical','Administrative'])+'<label>Local .txt fixture<input type="file" name="file" accept=".txt,text/plain" required></label>',async b=>{
  if(!b.file||typeof b.file.arrayBuffer!=='function'||!b.file.size||b.file.size>12288)throw new Error('Choose a non-empty .txt file up to 12 KiB');
  const bytes=new Uint8Array(await b.file.arrayBuffer()),data=btoa(String.fromCharCode(...bytes));
  selected=await api('cases/'+c.id+'/attachments','POST',{version:c.version,title:b.title,classification:b.classification,filename:b.file.name,data});await refresh();detail();
 },'Synthetic attachment saved');
}

function detail(){const c=selected,edit=specialist()&&c.status!=='Closed', add=(label,a)=>edit?btn(label,a):'';
 const meta=[['Employee',c.employeeName??'Restricted'],['Department',c.department],['Site',c.site],['Case type',c.type??'Restricted'],['Opened',showDate(c.opened)],['Next review',showDate(c.review)],['Owner',c.owner??'Restricted'],['Priority',c.priority??'Restricted'],...(specialist()?[['Employment status',c.employeeStatus??'Active']]:[])];
 let main=card('Case information','<div class="meta-grid">'+meta.map(([k,v])=>'<div><span class="muted">'+k+'</span><strong>'+esc(v)+'</strong></div>').join('')+'</div>'+(specialist()?'<div class="record"><span class="muted">Intake summary</span><p>'+esc(c.summary||'No summary')+'</p></div>':''),edit?btn('Edit review','review')+btn('Assign','assign'):'');
 if(specialist())main+=assessmentCard(c,edit);
 const ack=(a,k)=>user.role==='Employee'&&c.status!=='Closed'&&!a.acknowledgedAt&&['Approved','Implemented','Completed'].includes(a.status)?btn('Acknowledge receipt','acknowledge:'+k+':'+a.id):((a.acknowledgedAt||a.acknowledgement?.at)?pill('Acknowledged'):'');
 if(c.accommodations)main+=card('Accommodations',records(c.accommodations,a=>makeRow(a.title,showDate(a.start)+' – '+showDate(a.end)+(specialist()&&a.proposedByName?' · Proposed by '+a.proposedByName:''),pill(a.status)+ack(a,'accommodation')+actionsFor(a,{Proposed:['Approved','Declined'],Approved:['Implemented','Declined']},'accommodationStatus','accommodation'))),add('+ Add','accommodation'));
 if(c.plan)main+=card('Return-to-work plan',records(c.plan,a=>makeRow(a.percent+'% of regular hours',showDate(a.start)+' – '+showDate(a.end)+(specialist()&&a.proposedByName?' · Proposed by '+a.proposedByName:''),pill(a.status)+ack(a,'phase')+actionsFor(a,{Proposed:['Approved','Cancelled'],Approved:['Completed','Cancelled']},'phaseStatus','phase'))),add('+ Add phase','phase'));
 if(c.actions)main+=card('Tasks',records(c.actions,a=>makeRow(a.title,'Due '+showDate(a.due)+(a.assigneeName?' · '+a.assigneeName:'')+(a.visibility?' · '+a.visibility:''),a.done?pill('Completed'):edit?btn('Complete','completeTask:'+a.id)+btn('Reassign','taskAssign:'+a.id):pill('Open'))),add('+ Task','task'));
 if(c.messages)main+=card('Case correspondence',records(c.messages,m=>makeRow(m.text,m.authorName+' · '+showDate(m.at)+(m.visibility?' · '+m.visibility:''))),c.status!=='Closed'&&(specialist()||user.role==='Employee')?btn('+ Message','message'):'');
 if(c.history)main+=card('Decision and assignment history',records([...c.history].reverse(),h=>makeRow(h.kind+': '+(h.from??'Unassigned')+' → '+(h.to??'Unassigned'),h.actorName+' · '+showDate(h.at)+' · '+h.reason)));
 let side=card('Workflow','<p class="muted">Current stage: '+esc(c.status)+'</p><div class="timeline">'+states.map((s,i)=>'<span class="step '+(s===c.status?'current':i<states.indexOf(c.status)?'done':'')+'">'+s+'</span>').join('')+'</div>'+(c.hold?'<div class="record">'+pill('On hold')+'<p>'+esc(c.hold.reason)+'</p><p class="muted">Reviews and tasks remain due.</p></div>':c.onHold?'<div class="record">'+pill('On hold')+'</div>':'')+(specialist()?'<div class="actions record">'+(c.hold?btn('Resume case','resume'):((edges[c.status]??[]).map(s=>btn(s==='Assessment'&&c.status==='Closed'?'Reopen case':'Move to '+s,'transition:'+s)).join('')+(edit?btn('Place on hold','hold'):'')))+'</div>':''));
 if(specialist()){side+=card('Absence and claim',records(c.absence,a=>makeRow(a.kind,showDate(a.start)+' – '+showDate(a.end)))+'<div class="record"><span class="muted">Claim reference</span><p>'+esc(c.claimRef||'None')+'</p>'+add('Edit claim','claim')+'</div>',add('+ Absence','absence'));
 side+=card('Restricted functional abilities',records(c.restrictions,a=>makeRow(a.text,'Review '+showDate(a.review))),add('+ Record','restriction'));
 side+=card('Restricted case notes',records(c.notes,a=>makeRow(a.text,a.author+' · '+showDate(a.at))),add('+ Note','note'));
 side+=card('Document register','<p class="muted">Synthetic .txt attachments only; existing metadata-only records are retained. Not a production document vault.</p>'+records(c.documents,a=>makeRow(a.title,a.classification+' · '+showDate(a.date)+(a.attachmentId?' · '+a.size+' bytes':' · Metadata only'),a.attachmentId?'<a class="small download-link" href="/api/cases/'+encodeURIComponent(c.id)+'/attachments/'+encodeURIComponent(a.attachmentId)+'" download>Download fixture</a>':'')),edit?btn('+ Register metadata','document')+btn('+ Attach fixture','uploadFixture'):'')}

 shell('<button class="back" data-action="nav:cases">‹ Back to case register</button>'+head(c.id+' — '+(c.employeeName??c.department),c.type??'Restricted case summary')+'<div class="detail-top">'+pill(c.status)+(c.priority?pill(c.priority):'')+'</div><div class="detail-grid"><div class="stack">'+main+'</div><div class="stack">'+side+'</div></div>')}
async function audit(){const list=await api('audit');shell(head('Audit log','Tenant-scoped read and write events. Restricted reasons, notes and messages are excluded.')+'<section class="card tablecard"><div class="tablehead"><h2>Recent activity (up to 300 events)</h2></div><div class="tablewrap"><table><thead><tr><th>Time</th><th>Case</th><th>Actor ID</th><th>Kind</th><th>Event</th><th>Change</th></tr></thead><tbody>'+list.map(a=>'<tr><td>'+esc(new Date(a.at).toLocaleString())+'</td><td>'+esc(a.case_id)+'</td><td>'+esc(a.actor)+'</td><td>'+pill(a.kind)+'</td><td>'+esc(a.event)+'</td><td>'+esc(a.details?.to!=null?(a.details.from??'—')+' → '+a.details.to:a.details?.count!=null?a.details.count+' records':a.details?.version!=null?'v'+a.details.version:'—')+'</td></tr>').join('')+'</tbody></table></div></section>')}
const field=(name,label,type='text',value='',opts=null,required=true)=>'<label>'+esc(label)+(opts?'<select name="'+name+'">'+opts.map(o=>{let [v,t]=Array.isArray(o)?o:[o,o];return '<option value="'+esc(v)+'" '+(v===value?'selected':'')+'>'+esc(t)+'</option>'}).join('')+'</select>':type==='textarea'?'<textarea name="'+name+'" '+(required?'required':'')+'>'+esc(value)+'</textarea>':'<input name="'+name+'" type="'+type+'" value="'+esc(value)+'" '+(type==='number'?'min="1" max="100"':'')+' '+(required?'required':'')+'>')+'</label>';
function form(title,fields,handler,success='Saved successfully'){modal.innerHTML='<h2 id="modal-title">'+esc(title)+'</h2><form class="form">'+fields+'<div class="error" role="alert"></div><div class="formfoot"><button type="button" class="secondary" id="cancel">Cancel</button><button class="primary" type="submit">Save</button></div></form>';modal.showModal();modal.querySelector('#cancel').onclick=()=>modal.close();modal.querySelector('form').onsubmit=async e=>{e.preventDefault();const b=Object.fromEntries(new FormData(e.target));const save=e.target.querySelector('[type=submit]');save.disabled=true;try{await handler(b);modal.close();if(success)toast(success)}catch(err){modal.querySelector('.error').textContent=err.message}finally{save.disabled=false}}}
async function open(id){selected=await api('cases/'+id);page='detail';detail()}
async function mutate(action,data){selected=await api('cases/'+selected.id,'PATCH',{version:selected.version,action,data});await refresh();detail()}
function editForm(action){const c=selected,d=now();const forms={
 review:['Edit review and priority',field('review','Next review','date',c.review)+field('priority','Priority','text',c.priority,priorities)+field('reason','Reason for change (restricted)','textarea')],
 assign:['Assign case',field('ownerId','Assigned specialist','text',c.ownerId??'',ownerOptions())+field('reason','Assignment reason (restricted)','textarea')],
 hold:['Place case on hold',field('reason','Hold reason (restricted)','textarea')],
 resume:['Resume case',field('reason','Resume reason (restricted)','textarea')],
 message:['Add case correspondence',field('text','Synthetic message','textarea')+(specialist()?field('visibility','Visibility','text','Internal',['Internal','Employee']):'')],
 task:['Add task',field('title','Task name')+field('due','Due date','date',d)+field('visibility','Visibility','text','Internal',['Internal','Employee'])+field('assigneeId','Responsible specialist','text',c.ownerId??'',ownerOptions())],
 accommodation:['Propose accommodation',field('title','Work adjustment (no medical details)')+field('start','Start date','date',d)+field('end','End date','date',d)],
 phase:['Propose return-to-work phase',field('start','Start date','date',d)+field('end','End date','date',d)+field('percent','Percentage of regular hours','number','50')],
 note:['Add restricted note',field('text','Synthetic specialist note','textarea')],
 restriction:['Record functional restriction',field('text','Functional ability / restriction','textarea')+field('review','Review date','date',d)],
 absence:['Record absence',field('start','Start date','date',d)+field('end','End date','date',d)+field('kind','Absence category','text','Disability leave',['Disability leave','Workplace injury','Other leave'])],
 claim:['Workers’ compensation / insurer reference',field('reference','Reference','text',c.claimRef??'',null,false)],
 document:['Register document metadata',field('title','Document title')+field('classification','Classification','text','Restricted medical',['Restricted medical','Administrative'])+field('date','Document date','date',d)]};
 if(forms[action])form(...forms[action],b=>mutate(action,b))}
function decisionForm(action,data,title){form(title,field('reason','Decision reason (restricted to specialists)','textarea'),b=>mutate(action,{...data,...b}))}
function acknowledgeForm(kind,id){form('Acknowledge receipt','<p class="muted">This records receipt of the arrangement only. It is not consent or acceptance of employment terms.</p>',()=>mutate('acknowledge',{kind,id}))}
function taskAssignForm(id){const t=selected.actions.find(x=>x.id===id);form('Reassign task',field('assigneeId','Responsible specialist','text',t.assigneeId??'',ownerOptions())+field('reason','Assignment reason (restricted)','textarea'),b=>mutate('taskAssign',{id,...b}))}
function newCase(){const d=now(),emp=user.role==='Employee';form(emp?'Create request':'Create disability or accommodation case',(emp?'':field('employeeId','Employee','text',people[0]?.id,people.map(p=>[p.id,p.name+' — '+p.department])))+field('type','Request type','text',emp?'Workplace accommodation':types[0],emp?['Workplace accommodation','Leave / absence']:types)+(emp?'':field('priority','Priority','text','Normal',priorities)+field('ownerId','Assigned specialist','text',user.id,ownerOptions()))+field('opened','Intake date','date',d)+field('review','Review date','date',d)+field('summary','Synthetic request summary','textarea','',null,false),async b=>{const c=await api('cases','POST',b);await refresh();await open(c.id)})}
app.addEventListener('click',async e=>{const button=e.target.closest('button[data-action]');if(!button)return;const [a,b,c]=button.dataset.action.split(':');try{
 if(a==='login'){user=await api('demo-login','POST',{persona:b});page='dashboard';filter=statusFilter='';queueFilter=queueKind='all';await refresh();dashboard()}
 else if(a==='logout'){await api('logout','POST',{});user=null;cases=[];people=[];staff=[];selected=null;queueData=null;hrisPreviewResult=hrisRecords=hrisReceipt=reminderRules=reminderReceipt=assessmentPolicy=null;reminderFilter='all';login()}
 else if(a==='nav'){page=b;await refresh();if(b==='dashboard')dashboard();else if(b==='cases')register();else if(b==='queue')await queue();else if(b==='hris')await hrisView();else if(b==='reminders')await remindersView();else if(b==='policy')await assessmentPolicyView();else if(b==='reports')await reportsView();else await audit()}
 else if(a==='open')await open(b);
 else if(a==='new')newCase();
 else if(a==='transition')decisionForm(a,{status:b},b==='Assessment'&&selected.status==='Closed'?'Reopen case':'Move to '+b);
 else if(a==='completeTask')await mutate(a,{id:b});
 else if(a==='accommodationStatus'||a==='phaseStatus')decisionForm(a,{id:b,status:c},'Record '+c.toLowerCase()+' decision');
 else if(a==='acknowledge')acknowledgeForm(b,c);
 else if(a==='taskAssign')taskAssignForm(b);
 else if(a==='hrisPreview')importForm();
 else if(a==='hrisApply')applyImport();
 else if(a==='hrisDiscard'){hrisPreviewResult=hrisRecords=null;await hrisView()}
 else if(a==='reminderPolicy')reminderPolicyForm();
 else if(a==='reminderGenerate')reminderGenerateForm();
 else if(a==='reminderReview')reminderReviewForm(b);
 else if(a==='editAssessmentPolicy')assessmentPolicyForm();
 else if(a==='assessmentDraft')assessmentForm();
 else if(a==='assessmentEdit')assessmentForm(b);
 else if(a==='completeAssessment')decisionForm(a,{id:b},'Complete structured assessment');
 else if(a==='withdrawAssessment')decisionForm(a,{id:b},'Withdraw assessment draft');
 else if(a==='confirmProposalOwner')decisionForm(a,{kind:b,id:c},'Confirm legacy proposal ownership');
 else if(a==='uploadFixture')uploadFixtureForm();
 else editForm(a);
 }catch(err){toast(err.message)}});
app.addEventListener('input',e=>{if(e.target.id==='search'){filter=e.target.value;$('#case-rows').innerHTML=rows(filtered())}});
app.addEventListener('change',e=>{if(e.target.id==='status-filter'){statusFilter=e.target.value;$('#case-rows').innerHTML=rows(filtered())}else if(e.target.id==='queue-owner'){queueFilter=e.target.value;$('#queue-rows').innerHTML=queueRows()}else if(e.target.id==='queue-kind'){queueKind=e.target.value;$('#queue-rows').innerHTML=queueRows()}else if(e.target.id==='reminder-filter'){reminderFilter=e.target.value;$('#outbox-rows').innerHTML=outboxRows()}});
try{user=await api('me');await refresh();dashboard()}catch{login()}

const $=id=>document.getElementById(id), el=(tag,text,cls)=>{const n=document.createElement(tag);if(text!==undefined)n.textContent=text;if(cls)n.className=cls;return n};
let cases=[],selected=null,view="overview",reports=null,offset=0,generation=0;
const token=document.querySelector('meta[name="demo-token"]').content;
async function api(path,body){const options={headers:{'X-Demo-Token':token,'X-Demo-Role':$('role').value}};if(body){options.method='POST';options.headers['Content-Type']='application/json';options.body=JSON.stringify(body)}const r=await fetch('/api/'+path,options);const data=await r.json();if(!r.ok)throw Error(data.error);return data}
function reportQuery(){const q=new URLSearchParams(),from=$('from').value,to=$('to').value;if(from)q.set('from',from+'T00:00:00Z');if(to){const end=new Date(to+'T00:00:00Z');end.setUTCDate(end.getUTCDate()+1);q.set('to',end.toISOString())}if($('severity').value)q.set('severity',$('severity').value);if($('mine').checked)q.set('mine','true');return q}
async function load(){
 const g=++generation,query=reportQuery(),paged=new URLSearchParams(query);paged.set('offset',String(offset));paged.set('limit','25');
 const [newCases,overview,queue,breaches]=await Promise.all([api('incidents'),api('analytics?'+query),api('work-queue?'+paged),api('breach-register?'+paged)]);
 if(g!==generation)return;cases=newCases;reports={overview,queue,breaches};if(!cases.some(c=>c.id===selected))selected=cases[0]?.id??null;render();
}
function showView(next){view=next;offset=0;reports=null;render();load().catch(e=>$('feedback').textContent=e.message)}
function switchCase(id){selected=id;view='cases';render()}
function metric(parent,label,value){const m=el('div',undefined,'metric');m.append(el('span',label),el('strong',String(value)));parent.append(m)}
function bars(parent,title,values){const p=el('section',undefined,'panel chart');p.append(el('h2',title));const max=Math.max(1,...Object.values(values));for(const [k,v] of Object.entries(values)){const row=el('div',undefined,'bar-row'),meter=el('progress');meter.max=max;meter.value=v;meter.setAttribute('aria-label',pretty(k)+': '+v);row.append(el('span',pretty(k)),meter,el('b',String(v)));p.append(row)}parent.append(p)}
function renderReport(){
 const head={overview:['Privacy overview','Monitor risk, regulatory obligations and response performance.'],queue:['Privacy work queue','Prioritized cases requiring action.'],breaches:['Privacy breach register','Confirmed breaches, including non-reportable cases.'],cases:['Incident register','Monitor cases, risk decisions and corrective actions.']}[view];
 $('heading').textContent=head[0];$('subtitle').textContent=head[1];document.querySelectorAll('[data-view]').forEach(b=>b.setAttribute('aria-pressed',String(b.dataset.view===view)));
 $('workspace').hidden=view!=='cases';$('reportFilters').hidden=view==='cases';$('reportView').hidden=view==='cases';$('metrics').hidden=view!=='overview';$('reportView').replaceChildren();$('metrics').replaceChildren();
 if(view==='cases'||!reports)return;
 const r=reports.overview,p=$('reportView');
 if(view==='overview'){
  for(const [label,value] of [['Reported incidents',r.totals.incidents],['Open cases',r.totals.open],['Confirmed breaches',r.totals.confirmedBreaches],['Overdue obligations',r.byDeadline.OVERDUE]])metric($('metrics'),label,value);
  const grid=el('div',undefined,'reports-grid');bars(grid,'Incidents by severity',r.bySeverity);bars(grid,'Lifecycle stages',r.byStage);bars(grid,'Operational risk',r.byRisk);bars(grid,'Regulatory deadlines',r.byDeadline);bars(grid,'Human risk determinations',r.byDecision);bars(grid,'Root cause categories',r.byRootCause);p.append(grid);
  const response=el('section',undefined,'panel');response.append(el('h2','Response performance'));const m=el('div',undefined,'metrics response-metrics');for(const [label,k] of [['First triage','firstTriage'],['Containment started','firstContainmentStart'],['Latest closure','latestClosure']]){const x=r.response[k];metric(m,label,x.meanHours===null?'Not measured':x.meanHours+' h');m.lastChild.append(el('small',x.samples+' measured cases'))}response.append(m);p.append(response);
  const n=el('div',undefined,'reports-grid');bars(n,'Notification obligations',r.notification);bars(n,'Corrective tasks',{Open:r.correctiveTasks.open,Completed:r.correctiveTasks.completed});p.append(n);
  const impact=el('section',undefined,'panel');impact.append(el('h2','Affected-person reporting'),el('p',r.totals.knownAffectedSum+' summed reported affected persons across '+r.totals.knownAffectedCases+' confirmed cases with known counts; '+r.totals.unknownAffectedCases+' confirmed cases with unknown counts. Not deduplicated individuals.'));p.append(impact);
  const monthly=el('section',undefined,'panel');monthly.append(el('h2','Reported incidents by month'));for(const m of r.monthly)monthly.append(el('p',m.month+' — '+m.reported+' incidents / '+m.confirmed+' confirmed breaches'));if(!r.monthly.length)monthly.append(el('p','No cases in this reporting cohort.'));p.append(monthly);
  return;
 }
 const data=reports[view],panel=el('section',undefined,'panel');panel.append(el('h2',data.total+' '+(view==='queue'?'cases requiring action':'confirmed breaches')));
 const wrap=el('div',undefined,'table-wrap'),table=el('table'),thead=el('thead'),tr=el('tr');
 const headings=view==='queue'?['Case','Severity / stage','Action required','Deadline','Open tasks']:['Case','Reported (UTC)','Severity / stage','Affected persons','Human determination','Managed notice decision','Open obligations'];
 for(const h of headings){const th=el('th',h);th.scope='col';tr.append(th)}thead.append(tr);table.append(thead);const tbody=el('tbody');
 for(const x of data.items){const row=el('tr'),cell=el('td');cell.append(button(x.title,()=>switchCase(x.id),'link-button'));row.append(cell);
  const vals=view==='queue'?[pretty(x.severity)+' / '+pretty(x.stage),x.causes.map(pretty).join(', '),x.nextDeadline??'No fixed date',String(x.openTasks)]:[x.reportedAt,pretty(x.severity)+' / '+pretty(x.stage),x.persons===null?'Unknown':String(x.persons),pretty(x.decision),pretty(x.notificationDecision),String(x.openObligations)];
  for(const value of vals)row.append(el('td',value));tbody.append(row);
 }table.append(tbody);wrap.append(table);panel.append(wrap);if(!data.items.length)panel.append(el('p','No matching cases.'));
 const pager=el('div',undefined,'row pager');const prev=button('Previous',()=>{offset=Math.max(0,offset-25);reports=null;renderReport();load().catch(e=>$('feedback').textContent=e.message)},'secondary');prev.disabled=offset===0;const next=button('Next',()=>{offset=data.nextOffset;reports=null;renderReport();load().catch(e=>$('feedback').textContent=e.message)},'secondary');next.disabled=data.nextOffset===null;pager.append(prev,el('span',data.total?('Showing '+(offset+1)+'–'+(offset+data.items.length)+' of '+data.total):'0 results'),next);panel.append(pager);p.append(panel);
}
const pretty=s=>s.replaceAll('_',' ').toLowerCase().replace(/^./,c=>c.toUpperCase());
function button(text,fn,cls){const b=el('button',text,cls);b.type='button';b.addEventListener('click',fn);return b}
function form(parent,title,fields,submit,cmd){const f=el('form');f.append(el('strong',title));for(const x of fields){const l=el('label',x.label);let input;if(x.options){input=el('select');for(const op of x.options){const o=el('option',op);o.value=op;input.append(o)}}else{input=el(x.textarea?'textarea':'input');if(x.type)input.type=x.type;if(x.value!==undefined)input.value=x.value;if(x.min!==undefined)input.min=x.min;if(x.max!==undefined)input.max=x.max}input.name=x.name;input.required=x.required!==false;l.append(input);f.append(l)}const b=el('button',submit);f.append(b);f.onsubmit=async e=>{e.preventDefault();const values=Object.fromEntries(new FormData(f));for(const x of fields)if(x.type==='number')values[x.name]=values[x.name]===''?null:Number(values[x.name]);await cmd(values)};parent.append(f)}
async function action(i,name,data){try{$('feedback').textContent='Saving…';await api('incidents/'+i.id+'/'+name,{...data,version:i.version});await load();$('feedback').textContent='Saved to synthetic session.'}catch(e){$('feedback').textContent=e.message}}
function detectionPanel(d,i,officer){
 const panel=el('section');d.append(panel);const role=$('role').value;
 api('incidents/'+i.id+'/detection-history').then(data=>{
  if(!panel.isConnected||selected!==i.id||$('role').value!==role||data.version!==i.version||!data.items.length)return;
  panel.append(el('h3','Verified detection signals'));
  for(const {receipt:r,review} of data.items){const block=el('section',undefined,'panel');panel.append(block);block.append(el('strong',pretty(r.event.source)+' · '+pretty(r.event.signal)),el('p','Reported severity: '+r.event.severity+' · Observed '+new Date(r.event.observedAt).toLocaleString()),el('p',review?pretty(review.decision)+' — '+review.reason:'Pending independent review'));
   if(!review&&officer&&i.stage!=='CLOSED')form(block,'Review signal',[{label:'Disposition',name:'decision',options:['RELEVANT','DISMISSED']},{label:'Rationale',name:'reason',textarea:true}],'Record disposition',b=>action(i,'detection-review',{...b,eventDigest:r.eventDigest}));
  }
 }).catch(()=>{if(panel.isConnected)panel.append(el('p','Detection history unavailable.'))});
}
function assistantPanel(d,i,officer){
 const panel=el('section',undefined,'panel');d.append(panel);panel.append(el('h3','AI incident assistant'),el('p','Synthetic recommendations only. No live AI provider is connected. Human review does not change case facts or approve notifications.','sub'));
 if(i.stage!=='CLOSED')form(panel,'Request structured guidance',[
  {label:'Purpose',name:'purpose',options:['INTAKE','INVESTIGATION','RISK_SUPPORT','NOTICE_OUTLINE','EXECUTIVE_SUMMARY']},
  {label:'Reported event pattern',name:'eventType',options:['UNKNOWN','MISDIRECTED_DISCLOSURE','UNAUTHORIZED_ACCESS','LOST_DEVICE','THIRD_PARTY_EVENT','OTHER']},
  {label:'Data type (structured, no identifiers)',name:'dataType',options:['UNKNOWN','CONTACT','IDENTIFIERS','FINANCIAL','HEALTH','CREDENTIALS','OTHER']}
 ],'Generate synthetic recommendation',b=>action(i,'ai-request',{purpose:b.purpose,eventType:b.eventType,dataTypes:[b.dataType]}));
 const history=el('div');panel.append(history);history.append(el('p','Loading recommendation history…'));
 const role=$('role').value;
 api('incidents/'+i.id+'/ai-history').then(data=>{
  if(!history.isConnected||selected!==i.id||$('role').value!==role)return;
  history.replaceChildren();if(data.version!==i.version){history.append(el('p','Case changed; refresh before reviewing.'));return}
  if(!data.items.length)history.append(el('p','No recommendations yet.'));
  for(const {recommendation:r,review,stale} of [...data.items].reverse()){
   const block=el('section',undefined,'panel');history.append(block);
   block.append(el('strong',pretty(r.facts.purpose)+' · '+(review?pretty(review.decision):stale?'Stale — review needed':'Pending review')),el('p','Synthetic '+r.modelId+' · Review '+r.cycle+' · Case version '+r.sourceVersion,'sub'),el('p','Suggested classification: '+pretty(r.output.suggestedCategory)+' / '+pretty(r.output.suggestedSeverity)));
   for(const [label,values] of [['Suggested actions',r.output.actions],['Missing facts',r.output.missingFacts],['Draft outline',r.output.outline]]){block.append(el('strong',label));const ul=el('ul');for(const value of values)ul.append(el('li',pretty(value)));block.append(ul)}
   if(review)block.append(el('p','Human review: '+pretty(review.decision)+' — '+review.reason));
   if(!review&&officer&&r.requestedBy!=='10000000-0000-4000-8000-000000000003')form(block,'Independent review',[{label:'Decision',name:'decision',options:stale?['REJECTED']:['ACCEPTED','REJECTED']},{label:'Review rationale',name:'reason',textarea:true}],'Record review',b=>action(i,'ai-review',{...b,recommendationId:r.id}));
  }
 }).catch(()=>{if(history.isConnected)history.replaceChildren(el('p','Recommendation history unavailable.'))});
}
function render(){renderReport(); const list=$('list');list.replaceChildren();const q=$('filter').value.toLowerCase();for(const i of cases.filter(x=>(x.title+' '+x.category+' '+x.stage).toLowerCase().includes(q))){const b=el('button',undefined,'record'+(i.id===selected?' selected':''));b.append(el('span',i.severity,'pill '+i.severity),el('b',i.title),el('small',pretty(i.category)+' · '+pretty(i.stage)));b.onclick=()=>{selected=i.id;render()};list.append(b)}
 const d=$('detail'),i=cases.find(x=>x.id===selected);d.replaceChildren();if(!i){d.append(el('p','No incident selected.'));return}
 const head=el('div',undefined,'row');head.append(el('span',i.severity,'pill '+i.severity),el('span',pretty(i.stage),'pill'));d.append(head,el('h2',i.title),el('p',i.description),el('p','Case '+i.id.slice(0,8)+' • '+pretty(i.breach)+' • Affected: '+(i.persons??'Unknown'),'sub'));
 const cycle=i.reviewCycle??1;const currentAssessment=i.assessments.filter(a=>(a.cycle??1)===cycle).at(-1);d.append(el('p','Review '+cycle+' • Owner: '+i.ownerId+' • Investigators: '+((i.investigatorIds??[]).join(', ')||'Unassigned'),'sub'));const officer=$('role').value==='officer';const stages=['REPORTED','TRIAGE','CONTAINMENT','INVESTIGATION','ASSESSMENT','DECISION','REMEDIATION','LESSONS','CLOSED'];const next=stages[stages.indexOf(i.stage)+1];
 if(i.stage==='CLOSED'&&officer)form(d,'Reopen case',[{label:'New evidence / reason',name:'reason',textarea:true}],'Reopen',b=>action(i,'reopen',b));
 if(i.stage!=='CLOSED'){d.append(el('h3','Case actions'));
 if(officer){
 form(d,'Assign case',[{label:'Owner',name:'ownerId',options:['demo-officer','demo-investigator']},{label:'Investigators',name:'investigators',options:['demo-investigator','demo-officer','Both','None']},{label:'Assignment reason',name:'reason',textarea:true}],'Assign',b=>action(i,'assign',{ownerId:b.ownerId,investigatorIds:b.investigators==='Both'?['demo-investigator','demo-officer']:b.investigators==='None'?[]:[b.investigators],reason:b.reason}));
 if(['ASSESSMENT','DECISION','REMEDIATION','LESSONS'].includes(i.stage))form(d,'Start new review',[{label:'Reason for reassessment',name:'reason',textarea:true}],'Reassess',b=>action(i,'reassess',b));
 }

 if(['TRIAGE','CONTAINMENT','INVESTIGATION'].includes(i.stage))form(d,'Classify impact',[{label:'Breach classification',name:'breach',options:['CONFIRMED','NOT_A_BREACH','SUSPECTED','NOT_APPLICABLE']},{label:'Affected count (leave blank if unknown)',name:'persons',type:'number',min:0,required:false},{label:'Data categories, separated by commas',name:'dataCategories'},{label:'Affected systems, separated by commas',name:'systems'}],'Save classification',b=>action(i,'classify',{...b,persons:b.persons===0?0:b.persons,dataCategories:b.dataCategories.split(',').map(x=>x.trim()),systems:b.systems.split(',').map(x=>x.trim())}));
 if(['INVESTIGATION','ASSESSMENT','DECISION','REMEDIATION','LESSONS'].includes(i.stage))form(d,'Categorize root cause',[{label:'Category',name:'category',options:['HUMAN_ERROR','PROCESS_FAILURE','TECHNICAL_FAILURE','THIRD_PARTY','MALICIOUS_ACTIVITY','PHYSICAL_LOSS','OTHER','UNKNOWN']},{label:'Rationale',name:'reason',textarea:true}],'Save category',b=>action(i,'root-cause',b));
 if(i.stage==='ASSESSMENT')form(d,'Operational risk assessment',['sensitivity','misuse','harm','containment'].map(x=>({label:pretty(x)+' (1–5)',name:x,type:'number',value:3,min:1,max:5})).concat([{label:'Rationale',name:'rationale',textarea:true}]),'Record assessment',b=>action(i,'assess',b));
 if(i.stage==='DECISION'&&officer&&currentAssessment&&!currentAssessment.decision)form(d,'Human determination (synthetic)',[{label:'RROSH determination',name:'rrosh',options:['YES','NO']},{label:'Decision rationale',name:'rationale',textarea:true}],'Approve determination',b=>action(i,'decide',b));
 if(next&&(next!=='CLOSED'||officer))form(d,'Advance to '+pretty(next),[{label:'Transition rationale',name:'reason',textarea:true}],'Advance',b=>action(i,'transition',{...b,next}));
 form(d,'Add corrective task',[{label:'Task title',name:'title'}],'Add task',b=>action(i,'task',b));
 form(d,'Link synthetic evidence reference',[{label:'Document reference',name:'documentId'},{label:'SHA-256 (64 lowercase hex characters)',name:'sha256'},{label:'Description',name:'description',textarea:true}],'Link evidence',b=>action(i,'evidence',b));
 form(d,'Investigator note',[{label:'Note',name:'text',textarea:true}],'Add note',b=>action(i,'comment',b));
 }
 detectionPanel(d,i,officer);
 assistantPanel(d,i,officer);
 d.append(el('hr'),el('h3','Risk assessment'));for(const r of i.assessments){d.append(el('p','Review '+(r.cycle??1)+' · '+r.rating+' · Score '+r.score+' · '+r.rationale));if(r.decision)d.append(el('p','Human determination: '+r.decision.rrosh+' — '+r.decision.rationale))}
 d.append(el('h3','Regulatory obligations'));if(!i.obligations.length)d.append(el('p','No evaluated obligations yet.'));for(const o of i.obligations){d.append(el('p','Review '+(o.cycle??1)+' · '+o.recipient+' — '+pretty(o.status)+(o.deadline?' · Due '+new Date(o.deadline).toLocaleString():'')));if(officer&&i.stage!=='CLOSED'&&['PENDING','APPROVED'].includes(o.status))form(d,'Record obligation action',[{label:'Action',name:'kind',options:o.status==='PENDING'?['APPROVE','NOT_REQUIRED']:['DONE']},{label:'Rationale or synthetic receipt',name:'detail'}],'Save action',b=>action(i,'obligation',{...b,obligationId:o.id}))}
 d.append(el('h3','Corrective tasks'));for(const t of i.tasks){const row=el('div',undefined,'row');row.append(el('p',t.title+' — '+(t.done?'Complete':'Open')));if(!t.done&&i.stage!=='CLOSED')row.append(button('Complete',()=>action(i,'complete-task',{taskId:t.id}),'secondary'));d.append(row)}
 d.append(el('h3','Evidence references'));for(const e of i.evidence)d.append(el('p',e.documentId+' — '+e.description));
 d.append(el('h3','Assignment and review history'));for(const h of i.assignmentHistory??[])d.append(el('p',h.previousOwnerId+' → '+h.ownerId+' — '+h.reason));for(const h of i.reviewHistory??[])d.append(el('p','Review '+h.cycle+' · '+pretty(h.kind)+' — '+h.reason));for(const c of i.closureHistory??[])d.append(el('p','Review '+c.cycle+' closed — '+c.reason));
 d.append(el('h3','Case notes'));for(const c of i.comments)d.append(el('p',c.text));
 d.append(el('hr'),el('h3','Incident timeline'));const timeline=el('ol',undefined,'timeline');for(const evt of [...i.timeline].reverse()){const l=el('li');l.append(el('b',pretty(evt.type)),el('small',new Date(evt.at).toLocaleString()+' · '+evt.actorId));timeline.append(l)}d.append(timeline);
}
document.querySelectorAll('[data-view]').forEach(b=>b.onclick=()=>showView(b.dataset.view));$('applyFilters').onclick=()=>{offset=0;reports=null;renderReport();load().catch(e=>$('feedback').textContent=e.message)};$('role').onchange=()=>{reports=null;cases=[];render();offset=0;load().catch(e=>$('feedback').textContent=e.message)};$('filter').oninput=render;$('new').onclick=()=>$('modal').showModal();$('cancel').onclick=()=>$('modal').close();$('create').onsubmit=async e=>{e.preventDefault();try{const i=await api('incidents',{...Object.fromEntries(new FormData(e.target)),discoveryAt:new Date().toISOString()});selected=i.id;view='cases';e.target.reset();$('modal').close();await load()}catch(e){$('feedback').textContent=e.message}};load().catch(e=>$('feedback').textContent=e.message);

$('detect').onclick=()=>$('detectModal').showModal();$('detectCancel').onclick=()=>$('detectModal').close();$('detectForm').onsubmit=async e=>{e.preventDefault();try{const r=await api('simulate-detection',Object.fromEntries(new FormData(e.target)));selected=r.incidentId;view='cases';$('detectModal').close();await load();$('feedback').textContent='Synthetic detection: '+pretty(r.outcome)}catch(err){$('feedback').textContent=err.message}};

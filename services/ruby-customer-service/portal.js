import { types, scopes, roles, policy, managesPolicy, findTickets } from './queries.js';
import { readFileSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import { actions } from './workflow.js';

const stylesheet = readFileSync(new URL('./portal.css', import.meta.url), 'utf8');

const escape = value => String(value).replace(/[&<>"']/g, ch => ({
  '&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;'
})[ch]);
const labels = {
  Initiation:'New · L1 queue', L1Assessment:'L1 assessment', L1Forward:'Forwarded to L2',
  L2Assessment:'L2 assessment', L1Responded:'Awaiting client · L1 response',
  L2Responded:'Awaiting client · L2 response', ClosedSatisfied:'Closed · satisfied',
  ClosedStale:'Closed · stale'
};
const verbs = {assess:'Begin assessment', respond:'Send response', forward:'Forward to L2',
  reply:'Reply to support', satisfied:'Confirm satisfaction and close', reopen:'Reopen ticket'};

function ticketNumber(ticket) {
  return 'CS-' + String(ticket.number).padStart(6, '0');
}

function currentHolder(ticket) {
  switch (ticket.state) {
    case 'L1Responded':
    case 'L2Responded':
      return 'Client (' + ticket.owner + ')';
    case 'ClosedSatisfied':
    case 'ClosedStale':
      return 'Closed · no pending action';
    default:
      return ticket.level + ' support queue';
  }
}

export function page(actor,title,body) {
  return `<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
  <title>${escape(title)} · Ruby Customer Service</title><style>${stylesheet}</style><header><strong>Ruby Customer Service</strong>${actor ? `<span>${escape(actor.tenant)} · ${escape(actor.id)}</span>` : ''}</header>
  <main>${actor ? `<nav aria-label="Ticket menu"><a href="/">All tickets</a><a href="/search">Ticket queries</a><a href="/reports">Reports</a>
    ${managesPolicy(actor) ? '<a href="/visibility">Search visibility</a>' : ''}
    ${['Client','ClientAdmin'].includes(actor.role) ? '<a href="/tickets/new">Create ticket</a><a href="/#preferences">Notification preferences</a>' : ''}<form method="post" action="/logout"><button>Sign out / switch user</button></form></nav>` : ''}<h1>${escape(title)}</h1>${body}</main></html>`;
}
export function loginForm(invalid = false) {
  return page(null,'Sign in',`<section><form method="post" action="/login">
    ${invalid ? '<p role="alert">Check your username and token.</p>' : ''}
    <label>Username<input class="subject" name="login" autocomplete="username" required autofocus></label>
    <label>Token<input class="subject" type="password" name="token" autocomplete="current-password" required></label>
    <button>Sign in</button></form></section>`);
}

export function createForm(actor) {
  return page(actor,'Create ticket',`<section><form method="post" action="/tickets/new">
    <input type="hidden" name="requestId" value="${randomUUID()}">
    <label>Subject<input class="subject" name="subject" maxlength="200" required></label>
    <label>Ticket type<select class="subject" name="type" required><option value="">Choose a type</option>${options(types,'')}</select></label>
    <label>Description<textarea name="description" rows="5" maxlength="8000" required></textarea></label>
    <button>Create ticket</button></form></section>`);
}
export function overview(store,actor) {
  const alerts = store.db.prepare('SELECT ticket FROM alert WHERE tenant=? AND recipient=?').all(actor.tenant,actor.id);
  const tickets = store.list(actor);
  const rows = tickets.map(t => `<article data-state="${escape(t.state)}"><a href="/ticket/${encodeURIComponent(t.id)}">${ticketNumber(t)} · ${escape(t.subject)}</a>
    <br><small><span class="status">${labels[t.state]}</span> · Currently with: ${escape(currentHolder(t))}${t.state === 'Initiation' && alerts.some(a => a.ticket === t.id) ? ' · New in your L1 queue' : ''}</small></article>`).join('');
  let settings = '';
  if (['Client','ClientAdmin'].includes(actor.role)) {
    const current = store.preference(actor);
    const options = ['off','email','sms'].map(c =>
      `<option value="${c}" ${current === c ? 'selected' : ''}>${{off:'Off',email:'Email',sms:'SMS'}[c]}</option>`).join('');
    settings = `<section id="preferences"><form method="post" action="/preferences"><label>Notify me when my ticket status changes
    <select name="channel">${options}</select></label>
    <label class="contact-field sms-field">Mobile number with country code<input type="tel" name="sms" autocomplete="tel" placeholder="+1 202 555 0100" value="${escape(current === 'sms' ? store.destination(actor,'sms') : '')}"></label>
    <label class="contact-field email-field">Email address<input type="text" inputmode="email" name="email" autocomplete="email" value="${escape(current === 'email' ? store.destination(actor,'email') : '')}"></label>
    <button>Save preference</button></form></section>`;
  }
  return page(actor,'Tickets',settings + (rows || '<p>No tickets yet.</p>'));
}
export function detail(store,actor,id,authorizedResult=null) {
  const t = authorizedResult ?? store.get(actor,id);
  const history = store.db.prepare('SELECT * FROM history WHERE ticket=? AND tenant=? ORDER BY seq').all(id,t.tenant);
  const deliveries = store.db.prepare('SELECT channel,state,outcome,provider,at FROM delivery WHERE tenant=? AND ticket=? ORDER BY rowid DESC').all(t.tenant,id);
  const outcomes={queued:'queued',retrying:'waiting to retry',accepted:'accepted by provider',delivered:'delivered',
    failed:'failed',unconfirmed:'submission unconfirmed',sending:'submitting',canceled:'canceled',processed:'previously processed'};
  const notifications = deliveries.length ? '<h2>Notification history</h2><ul>' + deliveries.map(row =>
    `<li>${row.channel === 'sms' ? 'SMS' : 'Email'} ${outcomes[row.outcome]} · ${labels[row.state]} · <time>${escape(row.at)}</time>${row.provider ? ' · '+escape(row.provider) : (row.outcome==='queued' && !store.relayEnabled ? ' · Local queue only' : '')}</li>`).join('') + '</ul>' : '';
  const choices = authorizedResult ? [] : actions(t,actor);
  const form = choices.length ? `<form method="post"><input type="hidden" name="version" value="${t.version}">
    <label>Message<textarea name="note" maxlength="8000" rows="3"></textarea></label>
    ${choices.map(a => `<button name="action" value="${a}">${verbs[a]}</button>`).join('')}</form>` : '';
  return page(actor,ticketNumber(t) + ' · ' + t.subject,`<section data-state="${escape(t.state)}"><strong>Currently with: ${escape(currentHolder(t))}</strong><br><span class="status">${labels[t.state]}</span>
    <p>Organization: ${escape(t.tenant)}<br>Type: ${escape(t.type)}<br>Client: ${escape(t.owner)}${t.due ? '<br>Response due: '+escape(t.due) : ''}</p>${form}</section>
    ${notifications}<h2>Ticket history</h2>${history.map(h => `<article data-state="${escape(h.state)}"><strong class="status">${labels[h.state]}</strong>
    <br><time>${escape(h.at)}</time> · ${escape(h.actor)}<p>${escape(h.note)}</p></article>`).join('')}`);
}

function options(values,selected,names={}) {
  return values.map(v=>`<option value="${escape(v)}"${v===selected?' selected':''}>${escape(Object.hasOwn(names,v)?names[v]:v)}</option>`).join('');
}

export function visibility(store,actor,saved) {
  const org=store.db.prepare('SELECT domain,shared FROM organization WHERE tenant=?').get(actor.tenant);
  const roleFields=roles.map(role=>`<label>${escape(role)}<select class="subject" name="${role}">
    ${options(Object.keys(scopes),policy(store,{tenant:actor.tenant,role}),scopes)}</select></label>`).join('');
  return page(actor,'Search visibility',`<section><form method="post">
    <p>Organization: ${escape(actor.tenant)} · Search domain: ${escape(org.domain.slice(org.domain.indexOf(':')+1))}</p>
    <fieldset><legend>Maximum search scope by role</legend>${roleFields}</fieldset>
    <label><input type="checkbox" name="shared" value="yes" ${org.shared?'checked':''}>
    Include this organization’s tickets in other organizations’ searches within this domain</label>
    <p><button>Save visibility</button></p>${saved?'<p role="status">Search visibility saved.</p>':''}</form></section>`);
}

export function queryPage(store,actor,mode,params) {
  const value=key=>params.get(key) || '';
  const search=mode==='search';
  const rows=findTickets(store,actor,mode,params);
  let filters;
  if (search) {
    filters=`<label>Keywords<input class="subject" type="search" name="q" value="${escape(value('q'))}"></label>
      <label>Search scope<select name="scope">${options(Object.keys(scopes),value('scope') || 'all',scopes)}</select></label>
      <small>Your organization allows: ${escape(scopes[policy(store,actor)])}</small>`;
  } else {
    let orgField='';
    if (['L1','L2','RubyAdmin'].includes(actor.role)) {
      const orgs=store.db.prepare('SELECT tenant FROM organization ORDER BY tenant').all().map(o=>o.tenant);
      orgField=`<label>Organization<select name="org"><option value="">All organizations</option>${options(orgs,value('org'))}</select></label>`;
    }
    filters=`${orgField}<label>Created from (UTC)<input type="date" name="from" value="${escape(value('from'))}"></label>
      <label>Through (UTC)<input type="date" name="to" value="${escape(value('to'))}"></label>
      <label>Issuer<input name="issuer" value="${escape(value('issuer'))}"></label>
      <label>Ticket type<select name="type"><option value="">All types</option>${options([...types,'Unclassified'],value('type'))}</select></label>`;
  }
  const results=rows.map(t=>`<article data-state="${escape(t.state)}"><a href="/${mode}/${encodeURIComponent(t.id)}">${ticketNumber(t)} · ${escape(t.subject)}</a>
    <br><span class="status">${labels[t.state]}</span> <small>${escape(t.tenant)} · ${escape(t.owner)} · ${escape(t.type)} · ${escape(t.created?.slice(0,10) || '')}</small></article>`).join('');
  return page(actor,search?'Ticket queries':'Ticket report',`<section><form class="filters" method="get">${filters}
    <button>${search?'Search':'Run report'}</button></form></section><h2>${rows.length} ${rows.length===1?'ticket':'tickets'}</h2>${results}`);
}

import { randomUUID } from 'node:crypto';
import { actions } from './workflow.js';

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
  <title>${escape(title)} · Ruby Customer Service</title><style>
  *{box-sizing:border-box}body{margin:0;background:#f5f5f1;color:#202923;font:16px/1.55 "Inter",system-ui,sans-serif}
  header{background:#18352f;color:white;padding:1rem max(5vw,1rem);display:flex;justify-content:space-between;gap:1rem;flex-wrap:wrap}
  main{max-width:900px;margin:2.5rem auto;padding:0 1.2rem}h1{line-height:1.15}a{color:#11624f}
  nav{display:flex;flex-wrap:wrap;gap:1.2rem;margin-bottom:1.5rem}.subject{display:block;width:100%;font:inherit;padding:.55rem;margin-bottom:1rem}
  section,article{background:white;padding:1.2rem;margin:1rem 0;border:1px solid #d4dad5;border-radius:8px}
  .contact-field{display:none;margin:.75rem 0}.contact-field input{display:block;font:inherit;padding:.4rem}
  form:has(option[value="sms"]:checked) .sms-field,form:has(option[value="email"]:checked) .email-field{display:block}
  time,small{color:#50635b}textarea,select,button{font:inherit;padding:.55rem}textarea{display:block;width:100%}
  button{background:#175545;color:white;border:0;border-radius:4px;margin:.4rem .4rem 0 0;cursor:pointer}
  p{white-space:pre-wrap;overflow-wrap:anywhere}</style><header><strong>Ruby Customer Service</strong>${actor ? `<span>${escape(actor.tenant)} · ${escape(actor.id)}</span>` : ''}</header>
  <main>${actor ? `<nav aria-label="Ticket menu"><a href="/">All tickets</a>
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
    <label>Description<textarea name="description" rows="5" maxlength="8000" required></textarea></label>
    <button>Create ticket</button></form></section>`);
}
export function overview(store,actor) {
  const alerts = store.db.prepare('SELECT ticket FROM alert WHERE tenant=? AND recipient=?').all(actor.tenant,actor.id);
  const tickets = store.list(actor);
  const rows = tickets.map(t => `<article><a href="/ticket/${encodeURIComponent(t.id)}">${ticketNumber(t)} · ${escape(t.subject)}</a>
    <br><small>${labels[t.state]} · Currently with: ${escape(currentHolder(t))}${t.state === 'Initiation' && alerts.some(a => a.ticket === t.id) ? ' · New in your L1 queue' : ''}</small></article>`).join('');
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
export function detail(store,actor,id) {
  const t = store.get(actor,id);
  const history = store.db.prepare('SELECT * FROM history WHERE ticket=? AND tenant=? ORDER BY seq').all(id,actor.tenant);
  const queued = store.db.prepare('SELECT channel,state FROM delivery WHERE tenant=? AND ticket=? AND sent=0 ORDER BY rowid DESC').all(actor.tenant,id);
  const notifications = queued.length ? '<h2>Queued notifications</h2><ul>' + queued.map(row =>
    `<li>${row.channel === 'sms' ? 'SMS' : 'Email'} queued · ${labels[row.state]}</li>`).join('') + '</ul>' : '';
  const choices = actions(t,actor);
  const form = choices.length ? `<form method="post"><input type="hidden" name="version" value="${t.version}">
    <label>Message<textarea name="note" maxlength="8000" rows="3"></textarea></label>
    ${choices.map(a => `<button name="action" value="${a}">${verbs[a]}</button>`).join('')}</form>` : '';
  return page(actor,ticketNumber(t) + ' · ' + t.subject,`<section><strong>Currently with: ${escape(currentHolder(t))}</strong><br>${labels[t.state]}
    <p>Client: ${escape(t.owner)}${t.due ? '<br>Response due: '+escape(t.due) : ''}</p>${form}</section>
    ${notifications}<h2>Ticket history</h2>${history.map(h => `<article><strong>${labels[h.state]}</strong>
    <br><time>${escape(h.at)}</time> · ${escape(h.actor)}<p>${escape(h.note)}</p></article>`).join('')}`);
}

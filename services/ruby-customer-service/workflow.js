import { initializeQueries, types } from './queries.js';
import { DatabaseSync } from 'node:sqlite';
import { randomUUID } from 'node:crypto';

export class RequestError extends Error {
  constructor(status, message) { super(message); this.status = status; }
}

const waiting = ['L1Responded', 'L2Responded'];
const transitions = [
  ['Initiation', 'assess', 'L1', 'L1Assessment'],
  ['L1Assessment', 'respond', 'L1', 'L1Responded'],
  ['L1Assessment', 'forward', 'L1', 'L1Forward'],
  ['L1Forward', 'assess', 'L2', 'L2Assessment'],
  ['L2Assessment', 'respond', 'L2', 'L2Responded']
];

export function actions(ticket, actor) {
  if (ticket.tenant !== actor.tenant) return [];
  if (waiting.includes(ticket.state) && ticket.owner === actor.id)
    return ['reply', 'satisfied'];
  if (ticket.state === 'ClosedStale' && actor.role === 'RubyAdmin') return ['reopen'];
  return transitions.filter(([from,, role]) => from === ticket.state && role === actor.role)
    .map(([, action]) => action);
}

function nextMonth(time) {
  const date = new Date(time);
  const day = date.getUTCDate();
  date.setUTCDate(1);
  date.setUTCMonth(date.getUTCMonth() + 2, 0);
  date.setUTCDate(Math.min(day, date.getUTCDate()));
  return date.toISOString();
}

export class Tickets {
  constructor(path, directory, clock = () => new Date()) {
    this.users = directory;
    this.clock = clock;
    this.db = new DatabaseSync(path);
    this.db.exec(`
      PRAGMA journal_mode=WAL;
      PRAGMA busy_timeout=5000;
      CREATE TABLE IF NOT EXISTS ticket(id TEXT PRIMARY KEY, tenant TEXT, owner TEXT, subject TEXT,
        state TEXT, level TEXT, due TEXT, version INTEGER);
      CREATE INDEX IF NOT EXISTS tenant_queue ON ticket(tenant,state);
      CREATE INDEX IF NOT EXISTS deadline ON ticket(due);
      CREATE TABLE IF NOT EXISTS history(seq INTEGER PRIMARY KEY, ticket TEXT, tenant TEXT, actor TEXT,
        at TEXT, previous TEXT, state TEXT, note TEXT);
      CREATE TABLE IF NOT EXISTS ticket_number(number INTEGER PRIMARY KEY, ticket TEXT NOT NULL UNIQUE);
      INSERT INTO ticket_number(ticket)
        SELECT id FROM ticket WHERE NOT EXISTS (SELECT 1 FROM ticket_number WHERE ticket_number.ticket=ticket.id)
        ORDER BY ticket.rowid;
      CREATE VIEW IF NOT EXISTS numbered_ticket AS
        SELECT t.*, n.number FROM ticket t JOIN ticket_number n ON n.ticket=t.id;
      CREATE TABLE IF NOT EXISTS preference(tenant TEXT, owner TEXT, channel TEXT, PRIMARY KEY(tenant,owner));
      CREATE TABLE IF NOT EXISTS alert(ticket TEXT PRIMARY KEY, tenant TEXT, recipient TEXT);
      CREATE TABLE IF NOT EXISTS delivery(id TEXT PRIMARY KEY, ticket TEXT, tenant TEXT, owner TEXT,
        channel TEXT, state TEXT, at TEXT, sent INTEGER DEFAULT 0, retryAfter INTEGER DEFAULT 0);
    `);
    this.transaction(() => {
      initializeQueries(this);
      if (!this.db.prepare('PRAGMA table_info(delivery)').all().some(c=>c.name==='outcome')) {
        this.db.exec(`ALTER TABLE delivery ADD COLUMN outcome TEXT NOT NULL DEFAULT 'queued';
          ALTER TABLE delivery ADD COLUMN provider TEXT;
          ALTER TABLE delivery ADD COLUMN providerId TEXT;
          UPDATE delivery SET outcome='processed' WHERE sent=1;`);
      }
      const columns = this.db.prepare('PRAGMA table_info(preference)').all();
      if (!columns.some(c => c.name === 'destination'))
        this.db.exec('ALTER TABLE preference ADD COLUMN destination TEXT');
    });
  }
  transaction(fn) {
    this.db.exec('BEGIN IMMEDIATE');
    try { const result = fn(); this.db.exec('COMMIT'); return result; }
    catch (error) { this.db.exec('ROLLBACK'); throw error; }
  }
  list(actor) {
    if (actor.role === 'Client')
      return this.db.prepare('SELECT * FROM numbered_ticket WHERE tenant=? AND owner=? ORDER BY number DESC').all(actor.tenant, actor.id);
    return this.db.prepare('SELECT * FROM numbered_ticket WHERE tenant=? ORDER BY number DESC').all(actor.tenant);
  }
  get(actor, id) {
    const ticket = this.db.prepare('SELECT * FROM numbered_ticket WHERE tenant=? AND id=?').get(actor.tenant,id);
    if (!ticket || (actor.role === 'Client' && ticket.owner !== actor.id)) throw new RequestError(404,'Ticket unavailable');
    return ticket;
  }
  preference(actor) {
    return this.db.prepare('SELECT channel FROM preference WHERE tenant=? AND owner=?').get(actor.tenant,actor.id)?.channel ?? 'off';
  }
  destination(actor, channel) {
    const row = this.db.prepare('SELECT destination FROM preference WHERE tenant=? AND owner=? AND channel=?')
      .get(actor.tenant,actor.id,channel);
    return row?.destination ?? actor[channel] ?? '';
  }
  setPreference(actor, channel, value) {
    if (!['Client','ClientAdmin'].includes(actor.role) || !['off','sms','email'].includes(channel))
      throw new RequestError(400,'Unavailable notification channel');
    let destination = (value ?? '').trim();
    if (channel === 'sms') {
      destination = destination.replace(/[ ().-]/g,'');
      if (!/^\+[1-9]\d{6,14}$/.test(destination))
        throw new RequestError(400,'Enter a phone number with its country code, for example +1 202 555 0100.');
    }
    if (channel === 'email' && (destination.length > 254 || !/^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/.test(destination)))
      throw new RequestError(400,'Enter a valid email address.');
    this.transaction(() => {
      if (this.preference(actor) !== channel || this.destination(actor,channel) !== destination)
        this.db.prepare("UPDATE delivery SET sent=1,outcome='canceled' WHERE tenant=? AND owner=? AND sent=0").run(actor.tenant,actor.id);
      this.db.prepare('INSERT OR REPLACE INTO preference(tenant,owner,channel,destination) VALUES(?,?,?,?)')
        .run(actor.tenant,actor.id,channel,channel === 'off' ? null : destination);
    });
  }
  record(t, actor, previous, note, at) {
    this.db.prepare('INSERT INTO history(ticket,tenant,actor,at,previous,state,note) VALUES(?,?,?,?,?,?,?)')
      .run(t.id,t.tenant,actor,at,previous,t.state,note);
    const channel = this.preference({tenant:t.tenant,id:t.owner});
    if (channel !== 'off') this.db.prepare('INSERT INTO delivery(id,ticket,tenant,owner,channel,state,at,provider) VALUES(?,?,?,?,?,?,?,?)')
      .run(randomUUID(),t.id,t.tenant,t.owner,channel,t.state,at,this.providers?.[channel]?.name ?? null);
  }
  initiate(tenant, owner, subject, id = randomUUID(), description = 'Entered L1 queue', type = 'Other') {
    if (!types.includes(type)) throw new RequestError(400,'Choose a valid ticket type');
    const client = this.users.find(u => u.tenant === tenant && u.id === owner && ['Client','ClientAdmin'].includes(u.role));
    const agent = this.users.find(u => u.tenant === tenant && u.role === 'L1' && u.status === 'ACTIVE' && u.queueContact);
    if (!client || !agent || !subject?.trim()) throw new Error('Client, L1 queue contact and subject required');
    return this.transaction(() => {
      const existing = this.db.prepare('SELECT tenant,owner,subject FROM ticket WHERE id=?').get(id);
      if (existing) {
        if (existing.tenant === tenant && existing.owner === owner && existing.subject === subject) return id;
        throw new RequestError(409,'Open a new ticket form and try again.');
      }
      this.db.prepare('INSERT INTO ticket(id,tenant,owner,subject,state,level,due,version,type) VALUES(?,?,?,?,?,?,NULL,1,?)').run(id,tenant,owner,subject,'Initiation','L1',type);
      this.db.prepare('INSERT INTO ticket_number(ticket) VALUES(?)').run(id);
      this.db.prepare('INSERT INTO alert VALUES(?,?,?)').run(id,tenant,agent.id);
      this.record(this.get(client,id),owner,null,description,this.clock().toISOString());
      return id;
    });
  }
  move(t,state,actor,note,at) {
    const level = ['L1Forward','L2Assessment','L2Responded'].includes(state) ? 'L2' : t.level;
    this.db.prepare('UPDATE ticket SET state=?,level=?,due=?,version=version+1 WHERE id=?')
      .run(state,level,waiting.includes(state) ? nextMonth(at) : null,t.id);
    this.record({...t,state},actor,t.state,note,at);
  }
  change(actor,id,version,action,note='') {
    const result = this.transaction(() => {
      const t = this.get(actor,id);
      const at = this.clock().toISOString();
      if (t.due && t.due <= at) {
        this.move(t,'ClosedStale','system','Client response period expired',at);
        return 'Ticket closed as stale';
      }
      if (version !== t.version) return 'Ticket changed. Refresh and try again.';
      if (!actions(t,actor).includes(action)) throw new RequestError(403,'Action unavailable');
      if (typeof note !== 'string' || note.length > 8000 || (['respond','reply'].includes(action) && !note.trim()))
        throw new RequestError(400,'Enter a response of up to 8000 characters');
      const next = transitions.find(([from, verb]) => from === t.state && verb === action)?.[3]
        ?? (action === 'satisfied' ? 'ClosedSatisfied' : t.level + 'Assessment');
      this.move(t,next,actor.id,note.trim(),at);
    });
    if (result) throw new RequestError(409,result);
  }
  expire() {
    this.transaction(() => {
      const at = this.clock().toISOString();
      for (const t of this.db.prepare('SELECT * FROM ticket WHERE due<=?').all(at))
        this.move(t,'ClosedStale','system','Client response period expired',at);
    });
  }
}

import { RequestError } from './workflow.js';

export const types = ['Access and permissions','Equipment and device data','Integration and connectivity',
  'Data quality','Application error','Reporting and exports','Service request','Other'];
export const scopes = {mine:'My tickets',organization:'My organization’s tickets',all:'All tickets'};
export const roles = ['Client','ClientAdmin','L1','L2','RubyAdmin'];
export const managesPolicy = actor => ['ClientAdmin','RubyAdmin'].includes(actor.role);
const staff = actor => ['L1','L2','RubyAdmin'].includes(actor.role);

export function initializeQueries(store) {
  const db = store.db;
  db.exec(`CREATE TABLE IF NOT EXISTS organization(tenant TEXT PRIMARY KEY, domain TEXT NOT NULL, shared INTEGER DEFAULT 1);
    CREATE TABLE IF NOT EXISTS search_policy(tenant TEXT,role TEXT,scope TEXT NOT NULL,PRIMARY KEY(tenant,role));
    CREATE INDEX IF NOT EXISTS history_ticket_seq ON history(ticket,seq);`);
  if (!db.prepare('PRAGMA table_info(ticket)').all().some(c=>c.name==='type'))
    db.exec("ALTER TABLE ticket ADD COLUMN type TEXT NOT NULL DEFAULT 'Unclassified'");
  // An organization without an explicit domain is isolated from named domains.
  const domains = new Map();
  for (const user of store.users) {
    if (!domains.has(user.tenant)) domains.set(user.tenant,null);
    if (user.domain === undefined) continue;
    if (typeof user.domain !== 'string' || !user.domain.trim()) throw Error('Invalid organization domain');
    const domain = user.domain.trim();
    if (domains.get(user.tenant) && domains.get(user.tenant)!==domain)
      throw Error('Conflicting domains for '+user.tenant);
    domains.set(user.tenant,domain);
  }
  const save = db.prepare(`INSERT INTO organization(tenant,domain) VALUES(?,?)
    ON CONFLICT(tenant) DO UPDATE SET domain=excluded.domain`);
  for (const [tenant,domain] of domains) save.run(tenant,domain?'domain:'+domain:'tenant:'+tenant);
  db.exec("INSERT OR IGNORE INTO organization(tenant,domain) SELECT DISTINCT tenant,'tenant:'||tenant FROM ticket");
}

export function policy(store,actor) {
  return store.db.prepare('SELECT scope FROM search_policy WHERE tenant=? AND role=?').get(actor.tenant,actor.role)?.scope ?? 'all';
}

export function updatePolicy(store,actor,fields) {
  if (!managesPolicy(actor)) throw new RequestError(403,'Organization administrator required');
  store.transaction(()=>{
    for (const role of roles) {
      const scope = fields.get(role);
      if (!Object.hasOwn(scopes,scope)) throw new RequestError(400,'Choose a search scope for each role');
      store.db.prepare('INSERT OR REPLACE INTO search_policy VALUES(?,?,?)').run(actor.tenant,role,scope);
    }
    store.db.prepare('UPDATE organization SET shared=? WHERE tenant=?').run(Number(fields.get('shared')==='yes'),actor.tenant);
  });
}

// This same query authorizes both lists and read-only result drill-down.
export function findTickets(store,actor,mode,params,id=null) {
  const conditions = [];
  const values = [];
  function where(sql,...args) { conditions.push(sql); values.push(...args); }
  if (mode==='search') {
    const scope = params.get('scope') || 'all';
    if (!Object.hasOwn(scopes,scope)) throw new RequestError(400,'Unknown search scope');
    const limit = policy(store,actor);
    where('o.domain=(SELECT domain FROM organization WHERE tenant=?)',actor.tenant);
    where('(t.tenant=? OR o.shared=1)',actor.tenant);
    if (scope!=='all' || limit!=='all') where('t.tenant=?',actor.tenant);
    if (scope==='mine' || limit==='mine') where('t.owner=?',actor.id);
    const words = (params.get('q') || '').trim().toLowerCase().split(/\s+/).filter(Boolean);
    if (words.length>32) throw new RequestError(400,'Use up to 32 search terms');
    for (const word of words) where(`(instr(lower(t.subject),?) OR instr(lower(printf('CS-%06d',t.number)),?)
      OR EXISTS(SELECT 1 FROM history h WHERE h.ticket=t.id AND instr(lower(h.note),?)))`,word,word,word);
  } else if (mode==='reports') {
    if (!staff(actor)) where('t.tenant=?',actor.tenant);
    if (actor.role==='Client') where('t.owner=?',actor.id);
    for (const [key,column] of [['org','tenant'],['issuer','owner'],['type','type']]) {
      const value=params.get(key);
      if (value) where('t.'+column+'=?',value);
    }
    const from=params.get('from'), to=params.get('to');
    for (const date of [from,to].filter(Boolean)) {
      if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !Number.isFinite(Date.parse(date)) ||
          new Date(date).toISOString().slice(0,10)!==date) throw new RequestError(400,'Invalid report date');
    }
    if (from && to && from>to) throw new RequestError(400,'Start date must precede end date');
    if (from) where('substr(created,1,10)>=?',from);
    if (to) where('substr(created,1,10)<=?',to);
  } else throw new RequestError(404,'Unknown view');
  if (id) where('t.id=?',id);
  return store.db.prepare(`SELECT t.*, (SELECT at FROM history h WHERE h.ticket=t.id ORDER BY seq LIMIT 1) AS created
    FROM numbered_ticket t JOIN organization o ON o.tenant=t.tenant
    WHERE ${conditions.join(' AND ') || '1'} ORDER BY t.number DESC`).all(...values);
}

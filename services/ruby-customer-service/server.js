import { createServer } from 'node:http';
import { createHash, timingSafeEqual } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { IdentityService, AuthorizationService } from '@intrusionshield/identity';
import { Tickets, RequestError } from './workflow.js';
import { overview, detail, createForm } from './portal.js';

export function portal(store) {
  const users = store.users;
  const logins = new Set();
  const members = new Set();
  for (const u of users) {
    const member = JSON.stringify([u.tenant,u.id]);
    if (!u.tenant || !u.id || !u.login || u.login.includes(':') || !/^[a-f0-9]{64}$/i.test(u.tokenHash)
        || logins.has(u.login) || members.has(member)) throw Error('Invalid or duplicate directory entry');
    members.add(member);
    logins.add(u.login);
  }
  const lookup = (id,tenant) => users.find(u => u.id === id && u.tenant === tenant);
  const identity = new IdentityService({findById:lookup});
  const permissions = new AuthorizationService({getPermissions(id,tenant) {
    const user = lookup(id,tenant);
    return ['Client','ClientAdmin','L1','L2','RubyAdmin'].includes(user?.role)
      ? [{resource:'customer-service',action:'access'}] : [];
  }});
  return createServer(async (req,res) => {
    try {
      res.setHeader('Cache-Control','no-store');
      res.setHeader('Content-Security-Policy',"default-src 'none'; style-src 'unsafe-inline'; form-action 'self'; frame-ancestors 'none'; base-uri 'none'");
      const credentials = /^Basic ([a-zA-Z0-9+/=]+)$/i.exec(req.headers.authorization || '');
      const decoded = credentials ? Buffer.from(credentials[1],'base64').toString() : '';
      const split = decoded.indexOf(':');
      const login = decoded.slice(0,split);
      const digest = createHash('sha256').update(decoded.slice(split+1)).digest();
      const account = users.find(u => u.login === login);
      if (!account || !timingSafeEqual(digest,Buffer.from(account.tokenHash,'hex'))) {
        res.setHeader('WWW-Authenticate','Basic realm="Ruby Customer Service"');
        throw new RequestError(401,'Sign in with your provisioned account');
      }
      const actor = await identity.getIdentity(account.id,account.tenant);
      const access = await permissions.authorize({context:{identityId:actor.id,tenantId:actor.tenant},
        resource:'customer-service',action:'access'});
      if (actor.status !== 'ACTIVE' || !access.allowed) throw new RequestError(403,'Account unavailable');
      const path = new URL(req.url,'http://localhost').pathname;
      const ticket = /^\/ticket\/([a-zA-Z0-9_-]+)$/.exec(path);
      const creating = path === '/tickets/new';
      if (creating && !['Client','ClientAdmin'].includes(actor.role)) throw new RequestError(403,'Client account required');
      if (creating && req.method === 'GET') {
        res.writeHead(200,{'Content-Type':'text/html; charset=utf-8'}).end(createForm(actor));
        return;
      }
      if (req.method === 'GET' && (path === '/' || ticket)) {
        const html = ticket ? detail(store,actor,ticket[1]) : overview(store,actor);
        res.writeHead(200,{'Content-Type':'text/html; charset=utf-8'}).end(html);
        return;
      }
      if (req.method !== 'POST' || (!ticket && !creating && path !== '/preferences')) throw new RequestError(404,'Unknown route');
      // Browser form POSTs include the origin. Match the public origin behind a TLS proxy.
      const origin = process.env.RUBY_ORIGIN || 'http://' + req.headers.host;
      if (req.headers.origin !== origin) throw new RequestError(403,'Origin mismatch');
      let body = '';
      for await (const chunk of req) {
        body += chunk;
        if (body.length > 100000) throw new RequestError(413,'Form too large');
      }
      const fields = new URLSearchParams(body);
      if (creating) {
        const subject = (fields.get('subject') || '').trim();
        const description = (fields.get('description') || '').trim();
        const id = fields.get('requestId');
        if (!/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/.test(id) ||
            !subject || subject.length > 200 || !description || description.length > 8000)
          throw new RequestError(400,'Enter a subject (up to 200 characters) and description (up to 8000).');
        store.initiate(actor.tenant,actor.id,subject,id,description);
        res.writeHead(303,{Location:'/ticket/'+id}).end();
        return;
      }
      if (ticket) store.change(actor,ticket[1],Number(fields.get('version')),fields.get('action'),fields.get('note') || '');
      else {
        const channel = fields.get('channel');
        store.setPreference(actor,channel,fields.get(channel));
      }
      res.writeHead(303,{Location:ticket ? path : '/'}).end();
    } catch (error) {
      if (!error.status) console.error(error);
      res.writeHead(error.status || 500,{'Content-Type':'text/plain; charset=utf-8'}).end(error.status ? error.message : 'Request failed');
    }
  });
}

export async function deliver(store, relay, token) {
  if (!relay) return;
  for (const row of store.db.prepare('SELECT * FROM delivery WHERE sent=0 AND retryAfter<=? ORDER BY rowid LIMIT 100').all(Date.now())) {
    const user = store.users.find(u => u.tenant === row.tenant && u.id === row.owner);
    const to = user && store.destination(user,row.channel);
    if (user?.status === 'ACTIVE' && to && store.preference(user) === row.channel) {
      try {
        const response = await fetch(relay,{method:'POST',redirect:'error',signal:AbortSignal.timeout(10000),
        headers:{'Content-Type':'application/json','Idempotency-Key':row.id,Authorization:'Bearer '+token},
        body:JSON.stringify({channel:row.channel,to,ticket:row.ticket,state:row.state,at:row.at})});
        if (!response.ok) throw Error('Relay returned HTTP ' + response.status);
      } catch (error) {
        store.db.prepare('UPDATE delivery SET retryAfter=? WHERE id=?').run(Date.now()+30000,row.id);
        console.error('Notification postponed:',row.id,error.message);
        continue;
      }
    }
    store.db.prepare('UPDATE delivery SET sent=1 WHERE id=?').run(row.id);
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const users = JSON.parse(readFileSync(process.env.RUBY_DIRECTORY,'utf8'));
  const store = new Tickets(process.env.RUBY_DB || 'tickets.sqlite', users);
  const relay = process.env.RUBY_NOTIFICATION_RELAY;
  if (relay && (!relay.startsWith('https://') || !process.env.RUBY_RELAY_TOKEN)) throw Error('Configure an HTTPS relay and token');
  if (process.argv[2] === 'seed') {
    console.log(store.initiate(...process.argv.slice(3,6)));
    store.db.close();
  } else {
    let sending = false;
    const tick = async () => {
      try {
        store.expire();
        if (sending) return;
        sending = true;
        try { await deliver(store,relay,process.env.RUBY_RELAY_TOKEN); } finally { sending = false; }
      } catch (err) { console.error('Ticket worker:',err.message); }
    };
    await tick();
    setInterval(tick,30000).unref();
    const port = Number(process.env.PORT || 3100);
    portal(store).listen(port,'127.0.0.1', () => console.log('Portal ready at http://127.0.0.1:' + port));
  }
}

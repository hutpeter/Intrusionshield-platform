import { providers, processProvider } from './providers.js';
import { createServer } from 'node:http';
import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { IdentityService, AuthorizationService } from '@intrusionshield/identity';
import { Tickets, RequestError } from './workflow.js';
import { findTickets, managesPolicy, updatePolicy } from './queries.js';
import { overview, detail, createForm, loginForm, queryPage, visibility } from './portal.js';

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
  const sessions = new Map();
  function verify(login, token) {
    const account = users.find(u => u.login === login);
    const digest = createHash('sha256').update(token).digest();
    return account && timingSafeEqual(digest,Buffer.from(account.tokenHash,'hex')) ? account : null;
  }
  return createServer(async (req,res) => {
    try {
      res.setHeader('Cache-Control','no-store');
      res.setHeader('Content-Security-Policy',"default-src 'none'; style-src 'unsafe-inline'; form-action 'self'; frame-ancestors 'none'; base-uri 'none'");
      const path = new URL(req.url,'http://localhost').pathname;
      const origin = process.env.RUBY_ORIGIN || 'http://' + req.headers.host;
      const cookieFlags = 'Path=/; HttpOnly; SameSite=Lax' + (origin.startsWith('https://') ? '; Secure' : '');
      const sessionId = (req.headers.cookie || '').match(/(?:^|; *)ruby_session=([a-f0-9]{64})(?:;|$)/)?.[1];
      const session = sessions.get(sessionId);
      const browser = (req.headers.accept || '').includes('text/html');
      let fields;
      if (req.method === 'POST') {
        if (req.headers.origin !== origin) throw new RequestError(403,'Origin mismatch');
        let body = '';
        for await (const chunk of req) {
          body += chunk;
          if (body.length > 100000) throw new RequestError(413,'Form too large');
        }
        fields = new URLSearchParams(body);
      }
      if (path === '/logout' && fields) {
        sessions.delete(sessionId);
        res.writeHead(303,{Location:'/login','Set-Cookie':'ruby_session=; Max-Age=0; '+cookieFlags}).end();
        return;
      }
      if (path === '/login' && req.method === 'GET') {
        res.writeHead(200,{'Content-Type':'text/html; charset=utf-8'}).end(loginForm());
        return;
      }
      let account;
      if (path === '/login' && fields) {
        account = verify(fields.get('login'),fields.get('token') || '');
        if (!account || account.status !== 'ACTIVE') {
          res.writeHead(401,{'Content-Type':'text/html; charset=utf-8'}).end(loginForm(true));
          return;
        }
        sessions.delete(sessionId);
        const key = randomBytes(32).toString('hex');
        const now = Date.now();
        for (const [id,entry] of sessions) if (entry.until <= now) sessions.delete(id);
        sessions.set(key,{account,until:now + 8*60*60*1000});
        res.writeHead(303,{Location:'/','Set-Cookie':'ruby_session='+key+'; '+cookieFlags}).end();
        return;
      }
      if (session && session.until > Date.now()) account = session.account;
      else if (!browser) {
        // Preserve explicit Basic authentication for API callers.
        const credentials = /^Basic ([a-zA-Z0-9+/=]+)$/i.exec(req.headers.authorization || '');
        if (credentials) {
          const decoded = Buffer.from(credentials[1],'base64').toString();
          const split = decoded.indexOf(':');
          if (split > 0) account = verify(decoded.slice(0,split),decoded.slice(split+1));
        }
      }
      if (!account) {
        if (browser) { res.writeHead(303,{Location:'/login'}).end(); return; }
        throw new RequestError(401,'Sign in with your provisioned account');
      }
      const actor = await identity.getIdentity(account.id,account.tenant);
      const access = await permissions.authorize({context:{identityId:actor.id,tenantId:actor.tenant},
        resource:'customer-service',action:'access'});
      if (actor.status !== 'ACTIVE' || !access.allowed) throw new RequestError(403,'Account unavailable');
      const ticket = /^\/ticket\/([a-zA-Z0-9_-]+)$/.exec(path);
      const params = new URL(req.url,'http://localhost').searchParams;
      if (path === '/visibility') {
        if (!managesPolicy(actor)) throw new RequestError(403,'Organization administrator required');
        if (fields) {
          updatePolicy(store,actor,fields);
          res.writeHead(303,{Location:'/visibility?saved=1'}).end();
        } else if (req.method === 'GET') {
          res.writeHead(200,{'Content-Type':'text/html; charset=utf-8'}).end(visibility(store,actor,params.get('saved')==='1'));
        } else throw new RequestError(405,'Unsupported method');
        return;
      }
      const queryRoute = /^\/(search|reports)(?:\/([a-zA-Z0-9_-]+))?$/.exec(path);
      if (req.method === 'GET' && queryRoute) {
        const [,mode,id] = queryRoute;
        let html;
        if (id) {
          const [result] = findTickets(store,actor,mode,params,id);
          if (!result) throw new RequestError(404,'Ticket unavailable');
          html = detail(store,actor,id,result);
        } else html = queryPage(store,actor,mode,params);
        res.writeHead(200,{'Content-Type':'text/html; charset=utf-8'}).end(html);
        return;
      }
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
      if (creating) {
        const subject = (fields.get('subject') || '').trim();
        const description = (fields.get('description') || '').trim();
        const id = fields.get('requestId');
        if (!/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/.test(id) ||
            !subject || subject.length > 200 || !description || description.length > 8000)
          throw new RequestError(400,'Enter a subject (up to 200 characters) and description (up to 8000).');
        store.initiate(actor.tenant,actor.id,subject,id,description,fields.get('type') ?? 'Other');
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
  for (const row of store.db.prepare('SELECT * FROM delivery WHERE provider IS NULL AND sent=0 AND retryAfter<=? ORDER BY rowid LIMIT 100').all(Date.now())) {
    const user = store.users.find(u => u.tenant === row.tenant && u.id === row.owner);
    const to = user && store.destination(user,row.channel);
    if (user?.status === 'ACTIVE' && to && store.preference(user) === row.channel) {
      if (!store.db.prepare("UPDATE delivery SET outcome='sending' WHERE id=? AND sent=0").run(row.id).changes) continue;
      try {
        const response = await fetch(relay,{method:'POST',redirect:'error',signal:AbortSignal.timeout(10000),
        headers:{'Content-Type':'application/json','Idempotency-Key':row.id,Authorization:'Bearer '+token},
        body:JSON.stringify({channel:row.channel,to,ticket:row.ticket,state:row.state,at:row.at})});
        if (!response.ok) throw Error('Relay returned HTTP ' + response.status);
      } catch (error) {
        store.db.prepare("UPDATE delivery SET retryAfter=?,outcome='retrying' WHERE id=? AND sent=0").run(Date.now()+30000,row.id);
        console.error('Notification postponed:',row.id,error.message);
        continue;
      }
      store.db.prepare("UPDATE delivery SET sent=1,outcome='accepted' WHERE id=?").run(row.id);
    } else store.db.prepare("UPDATE delivery SET sent=1,outcome='canceled' WHERE id=?").run(row.id);
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const users = JSON.parse(readFileSync(process.env.RUBY_DIRECTORY,'utf8'));
  const store = new Tickets(process.env.RUBY_DB || 'tickets.sqlite', users);
  store.providers = process.env.RUBY_DELIVERY_MODE==='direct' ? providers(process.env) : {};
  if (process.env.RUBY_DELIVERY_MODE==='direct' && !Object.keys(store.providers).length)
    throw Error('Direct delivery requires an SMS or email provider');
  const relay = process.env.RUBY_NOTIFICATION_RELAY;
  store.relayEnabled = Boolean(relay);
  if (relay && Object.keys(store.providers).length) throw Error('Select direct providers or the HTTPS relay');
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
        try {
          await deliver(store,relay,process.env.RUBY_RELAY_TOKEN);
          for (const [channel,provider] of Object.entries(store.providers))
            await processProvider(store,channel,provider);
        } finally { sending = false; }
      } catch (err) { console.error('Ticket worker:',err.message); }
    };
    await tick();
    setInterval(tick,30000).unref();
    const port = Number(process.env.PORT || 3100);
    portal(store).listen(port,'127.0.0.1', () => console.log('Portal ready at http://127.0.0.1:' + port));
  }
}

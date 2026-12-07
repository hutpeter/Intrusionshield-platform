// Provider acceptance and delivery confirmation are separate events.
export function providers(env) {
  const result = {};
  if (env.TWILIO_ACCOUNT_SID || env.TWILIO_AUTH_TOKEN || env.TWILIO_FROM) {
    const sid = env.TWILIO_ACCOUNT_SID;
    if (!/^AC[0-9a-f]{32}$/i.test(sid || '') || !env.TWILIO_AUTH_TOKEN || !env.TWILIO_FROM)
      throw Error('Configure TWILIO_ACCOUNT_SID, TWILIO_AUTH_TOKEN and TWILIO_FROM for SMS');
    const base = 'https://api.twilio.com/2010-04-01/Accounts/'+sid+'/Messages';
    const headers = {Authorization:'Basic '+Buffer.from(sid+':'+env.TWILIO_AUTH_TOKEN).toString('base64')};
    result.sms = {
      name:'Twilio',
      send(to,text) { return [base+'.json',{method:'POST',headers,body:new URLSearchParams({From:env.TWILIO_FROM,To:to,Body:text})}]; },
      receipt(id) { return [base+'/'+encodeURIComponent(id)+'.json',{headers}]; },
      id(data) { return data.sid; },
      status(data) {
        if (['delivered','read'].includes(data.status)) return 'delivered';
        if (['failed','undelivered','canceled'].includes(data.status)) return 'failed';
        return 'accepted';
      }
    };
  }
  if (env.RESEND_API_KEY || env.RESEND_FROM) {
    if (!env.RESEND_API_KEY || !env.RESEND_FROM) throw Error('Configure RESEND_API_KEY and RESEND_FROM for email');
    const base='https://api.resend.com/emails';
    const headers={Authorization:'Bearer '+env.RESEND_API_KEY};
    result.email={
      name:'Resend',
      send(to,text,key) { return [base,{method:'POST',headers:{...headers,'Content-Type':'application/json','Idempotency-Key':key},
        body:JSON.stringify({from:env.RESEND_FROM,to:[to],subject:'Ruby Customer Service ticket update',text})}]; },
      receipt(id) { return [base+'/'+encodeURIComponent(id),{headers}]; },
      id(data) { return data.id; },
      status(data) {
        if (['delivered','opened','clicked'].includes(data.last_event)) return 'delivered';
        if (['bounced','failed','canceled','suppressed'].includes(data.last_event)) return 'failed';
        return 'accepted';
      }
    };
  }
  return result;
}

const messages = {
  Initiation:'was created', L1Assessment:'is under L1 assessment', L1Forward:'was forwarded to L2',
  L2Assessment:'is under L2 assessment', L1Responded:'has an L1 response awaiting your reply',
  L2Responded:'has an L2 response awaiting your reply', ClosedSatisfied:'was closed as satisfied',
  ClosedStale:'was closed after the response deadline'
};

export async function processProvider(store,channel,provider,request=fetch) {
  const db=store.db;
  const update=db.prepare('UPDATE delivery SET outcome=?,providerId=?,retryAfter=?,sent=? WHERE id=?');
  const rows=db.prepare(`SELECT d.*,n.number FROM delivery d JOIN ticket_number n ON n.ticket=d.ticket
    WHERE channel=? AND provider=? AND outcome IN ('queued','retrying','accepted') AND retryAfter<=?
    ORDER BY retryAfter,d.rowid LIMIT 100`).all(channel,provider.name,Date.now());
  for (const row of rows) {
    const polling=row.outcome==='accepted';
    const save=(state,id=row.providerId,delay=0)=>update.run(state,id,Date.now()+delay,
      Number(!['queued','retrying'].includes(state)),row.id);
    let args;
    if (polling) {
      args=provider.receipt(row.providerId);
    } else {
      const user=store.users.find(u=>u.id===row.owner && u.tenant===row.tenant);
      if (user?.status!=='ACTIVE' || store.preference(user)!==channel) { save('canceled'); continue; }
      const to=store.destination(user,channel);
      if (!to) { save('failed'); continue; }
      const text='Ruby Customer Service: CS-'+String(row.number).padStart(6,'0')+' '+messages[row.state]+'.';
      args=provider.send(to,text,row.id);
      // Commit before network I/O. A crash or ambiguous submission must not cause a second SMS.
      const claim=db.prepare("UPDATE delivery SET outcome='unconfirmed',sent=1 WHERE id=? AND outcome IN ('queued','retrying')").run(row.id);
      if (!claim.changes) continue;
    }
    try {
      const [url,init]=args;
      const res=await request(url,{...init,signal:AbortSignal.timeout(10000),redirect:'error'});
      if (polling && !res.ok) { save('accepted',row.providerId,300000); continue; }
      if (res.status===429) { save('retrying',null,60000); continue; }
      if (!res.ok) { save(res.status>=500 || res.status===408?'unconfirmed':'failed'); continue; }
      const data=await res.json();
      const id=polling?row.providerId:provider.id(data);
      if (typeof id!=='string' || !id) { save('unconfirmed'); continue; }
      save(provider.status(data),id,60000);
    } catch {
      save(polling?'accepted':'unconfirmed',row.providerId,300000);
    }
  }
}

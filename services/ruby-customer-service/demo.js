// Run in a private directory. Accounts authenticate with independently generated tokens.
import { writeFileSync } from 'node:fs';
import { createHash, randomBytes } from 'node:crypto';
import { Tickets } from './workflow.js';
const roles = ['Client','ClientAdmin','L1','L2','RubyAdmin'];
const logins = [];
const users = roles.map(role => {
  const id = role.toLowerCase();
  const token = randomBytes(32).toString('base64url');
  logins.push(id + ' ' + token);
  return {id, login:id, tenant:'demo', role, status:'ACTIVE', queueContact:role === 'L1',
    email:id+'@example.invalid',sms:'+12025550100',
    tokenHash:createHash('sha256').update(token).digest('hex')};
});
writeFileSync('directory.json',JSON.stringify(users,null,2),{mode:0o600,flag:'wx'});
writeFileSync('logins.txt',logins.join('\n')+'\n',{mode:0o600,flag:'wx'});
const store = new Tickets('tickets.sqlite',users);
store.initiate('demo','client','Invoice export stops before download');
store.db.close();
console.log('Demo created. Use a login from logins.txt in the local portal.');

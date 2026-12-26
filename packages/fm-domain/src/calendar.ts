import { FMError } from './fm.ts';
function check(ok:unknown,msg:string):asserts ok{if(!ok)throw new FMError('VALIDATION',msg)}
export function day(s:unknown):string{
  check(typeof s==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(s)&&s>='2000-01-01'&&s<='2099-12-31','Use a calendar date (YYYY-MM-DD, 2000–2099)');
  check(Number.isFinite(Date.parse(s))&&new Date(s+'T00:00:00Z').toISOString().slice(0,10)===s,'Invalid calendar date');return s;
}
export function addDays(d:string,n:number){return new Date(Date.parse(d+'T00:00:00Z')+n*86400000).toISOString().slice(0,10)}
export function localDay(t:Date,tz:string){
  const x=new Intl.DateTimeFormat('en-CA',{timeZone:tz,year:'numeric',month:'2-digit',day:'2-digit'}).formatToParts(t);
  return ['year','month','day'].map(k=>x.find(p=>p.type===k)?.value).join('-');
}
// Search first UTC instant of the next site-local calendar day; handles standard DST shifts.
export function endOfLocalDay(date:string,tz:string){
  const target=addDays(date,1),mid=Date.parse(target+'T00:00:00Z');let low=mid-36*3600000,high=mid+36*3600000;
  while(low<high){const m=Math.floor((low+high)/2);if(localDay(new Date(m),tz)>=target)high=m;else low=m+1}
  check(localDay(new Date(low-1),tz)===date,'Local date does not exist in site time zone');
  return new Date(low-1).toISOString();
}
export type Frequency='DAILY'|'WEEKLY'|'MONTHLY'|'ANNUAL';
export function matches(anchor:string,date:string,freq:Frequency,interval:number){
  if(date<anchor)return false;
  const n=Math.round((Date.parse(date)-Date.parse(anchor))/86400000);
  if(freq==='DAILY'||freq==='WEEKLY')return n%(interval*(freq==='WEEKLY'?7:1))===0;
  const [ay,am,ad]=anchor.split('-').map(Number),[y,m,d]=date.split('-').map(Number);
  const diff=(y-ay)*12+m-am,step=interval*(freq==='ANNUAL'?12:1);
  return diff>=0&&diff%step===0&&d===Math.min(ad,new Date(Date.UTC(y,m,0)).getUTCDate());
}

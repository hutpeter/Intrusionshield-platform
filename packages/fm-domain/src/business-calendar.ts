import {FMError} from './fm.ts';
import {day} from './calendar.ts';
export type BusinessCalendar = Readonly<{weekdays:readonly number[];opens:string;closes:string;holidays:readonly string[]}>;
const MIN=60000,DAY=86400000,STEP=6*3600000;
function valid(value:unknown,message:string):asserts value{if(!value)throw new FMError('VALIDATION',message)}
function minute(value:unknown,end=false){
 valid(typeof value==='string'&&(/^(?:[01]\d|2[0-3]):[0-5]\d$/.test(value)||(end&&value==='24:00')),'Use HH:MM, with 24:00 allowed only as closing time');
 const [h,m]=value.split(':').map(Number);return h*60+m;
}
export function calendarInput(input:BusinessCalendar):BusinessCalendar{
 valid(Array.isArray(input.weekdays)&&input.weekdays.length>=1&&input.weekdays.length<=7&&input.weekdays.every(x=>Number.isInteger(x)&&x>=0&&x<=6)&&new Set(input.weekdays).size===input.weekdays.length,'Select distinct weekdays (0 Sunday through 6 Saturday)');
 const opens=minute(input.opens),closes=minute(input.closes,true);
 valid(closes>opens,'Closing time must follow opening time on the same day');
 valid(Array.isArray(input.holidays)&&input.holidays.length<=366,'At most 366 excluded dates');
 const holidays=input.holidays.map(day);valid(new Set(holidays).size===holidays.length,'Duplicate excluded date');
 return {weekdays:[...input.weekdays].sort(),opens:input.opens,closes:input.closes,holidays:holidays.sort()};
}
// Calculate actual elapsed UTC milliseconds within configured local wall-time windows.
// Iterate offset-stable UTC segments and split discontinuities. IANA zone rules in the
// runtime determine local time; a forward gap consumes no time, a repeated working minute
// consumes actual elapsed time twice. No overnight, paused, or split shifts in this MVP.
export function businessDeadline(start:string,minutes:number,zone:string,input:BusinessCalendar):string{
 const cal=calendarInput(input),opens=minute(cal.opens)*MIN,closes=minute(cal.closes,true)*MIN;
 let cursor=Date.parse(start),remaining=minutes*MIN;
 valid(Number.isFinite(cursor)&&Number.isSafeInteger(minutes)&&minutes>0&&minutes<=525600,'Invalid SLA start or minutes');
 const formatter=new Intl.DateTimeFormat('en-US',{timeZone:zone,timeZoneName:'longOffset'});
 const offset=(t:number)=>{
  const z=formatter.formatToParts(new Date(t)).find(p=>p.type==='timeZoneName')?.value??'';
  if(z==='GMT')return 0;const m=/^GMT([+-])(\d{2}):(\d{2})(?::(\d{2}))?$/.exec(z);
  valid(m,'Unsupported time-zone offset');return (m[1]==='-'?-1:1)*(Number(m[2])*3600+Number(m[3])*60+Number(m[4]??0))*1000;
 };
 const limit=cursor+5*366*DAY,days=new Set(cal.weekdays),holidays=new Set(cal.holidays);
 while(cursor<limit){
  const delta=offset(cursor),cap=Math.min(limit,(Math.floor(cursor/STEP)+1)*STEP);
  let until=cap;
  if(offset(cap-1)!==delta){
   // Find first millisecond carrying the new offset within the six-hour segment.
   let lo=cursor+1,hi=cap-1;
   while(lo<hi){const mid=Math.floor((lo+hi)/2);if(offset(mid)===delta)lo=mid+1;else hi=mid}
   until=lo;
  }
  const localStart=cursor+delta, localEnd=until+delta;
  for(let midnight=Math.floor(localStart/DAY)*DAY;midnight<localEnd;midnight+=DAY){
   const d=new Date(midnight);
   if(!days.has(d.getUTCDay())||holidays.has(d.toISOString().slice(0,10)))continue;
   const a=Math.max(localStart,midnight+opens),b=Math.min(localEnd,midnight+closes);
   if(b<=a)continue;if(remaining<=b-a)return new Date(a+remaining-delta).toISOString();remaining-=b-a;
  }
  cursor=until;
 }
 throw new FMError('VALIDATION','Business SLA cannot be reached within the five-year calculation horizon');
}

import { createHash } from 'node:crypto';
import { DomainError, type RawInput } from './edmq.ts';

export type Field = 'eventId'|'tag'|'timestamp'|'receivedAt'|'value'|'unit';
export const fields:Field[]=['eventId','tag','timestamp','receivedAt','value','unit'];
export type SourceDraft = {id:string;name:string;protocol:string;columns:Record<Field,string>;mappings:{tag:string;pointId:string}[]};
export type SourceProfile = SourceDraft & {version:number;createdAt:string;createdBy:string};
export type ImportReference = {profileId:string;profileVersion:number;externalEventId:string;tag:string;batchId:string;row:number};
export type MappedRow = {input:RawInput;tag:string;externalEventId:string;row:number};
export type ImportReceipt = {id:string;profileId:string;profileVersion:number;sha256:string;rows:number;inserted:number;replayed:number;createdAt:string;createdBy:string};
export type ValidationPolicy = {scope:'tenant'|'site'|'point';target:string;lateMinutes:number|null;spikeDelta:number|null;flatlineIntervals:number|null};
export type PolicyVersion = ValidationPolicy & {version:number;createdAt:string;createdBy:string};
export const defaultPolicy:ValidationPolicy={scope:'tenant',target:'*',lateMinutes:null,spikeDelta:null,flatlineIntervals:null};
export const digest=(text:string)=>createHash('sha256').update(text,'utf8').digest('hex');
const fail=(message:string):never=>{throw new DomainError(message);};
const check=(ok:unknown,message:string)=>{if(!ok)fail(message);};
const string=(v:unknown,label:string,max=120)=>{check(typeof v==='string'&&v.trim().length>0&&v.length<=max,label+' required (max '+max+' characters)');return (v as string).trim();};

export function normalizeSource(input:SourceDraft,pointExists:(id:string)=>void):SourceDraft {
  check(input&&typeof input==='object','Source profile required');
  const id=string(input.id,'Profile ID'),name=string(input.name,'Source name'),protocol=string(input.protocol,'Source type');
  check(['CSV','Modbus TCP','Modbus RTU','BACnet','MQTT','OPC UA','REST API','Other'].includes(protocol),'Unsupported source type');
  check(input.columns&&typeof input.columns==='object','Column mapping required');
  const columns=Object.fromEntries(fields.map(f=>[f,string(input.columns[f],f+' column')])) as Record<Field,string>;
  check(new Set(Object.values(columns)).size===fields.length,'Each field must map to a distinct CSV column');
  check(Array.isArray(input.mappings)&&input.mappings.length>0&&input.mappings.length<=1000,'1–1,000 tag mappings required');
  const mappings=input.mappings.map(m=>{check(m&&typeof m==='object','Invalid tag mapping');const tag=string(m.tag,'External tag'),pointId=string(m.pointId,'Measurement point');pointExists(pointId);return {tag,pointId};});
  check(new Set(mappings.map(m=>m.tag)).size===mappings.length,'External tags must be unique');
  return {id,name,protocol,columns,mappings};
}

export function normalizePolicy(input:ValidationPolicy,validTarget:(s:string,t:string)=>void):ValidationPolicy {
  check(input&&typeof input==='object','Policy required');
  const scope=input.scope;
  check(['tenant','site','point'].includes(scope),'Invalid scope');
  const target=string(input.target,'Policy target');check(scope!=='tenant'||target==='*','Tenant scope target must be *');validTarget(scope,target);
  const {lateMinutes,spikeDelta,flatlineIntervals}=input;
  check(lateMinutes===null||(Number.isInteger(lateMinutes)&&lateMinutes>=1&&lateMinutes<=10080),'Late threshold must be null or 1–10,080 minutes');
  check(spikeDelta===null||(typeof spikeDelta==='number'&&Number.isFinite(spikeDelta)&&spikeDelta>0),'Spike threshold must be null or positive');
  check(flatlineIntervals===null||(Number.isInteger(flatlineIntervals)&&flatlineIntervals>=2&&flatlineIntervals<=100),'Flatline length must be null or 2–100 intervals');
  return {scope,target,lateMinutes,spikeDelta,flatlineIntervals};
}

/** Strict bounded RFC 4180-style parser, preserving quoted delimiters/newlines; no silent type/date coercion. */
export function parseCsv(csv:string):string[][] {
  check(typeof csv==='string'&&Buffer.byteLength(csv,'utf8')<=1_000_000&&csv.length>0,'CSV must contain 1–1,000,000 UTF-8 bytes');
  let text=csv.startsWith('\uFEFF')?csv.slice(1):csv;
  const rows:string[][]=[];let row:string[]=[],field='',quoted=false,closed=false,started=false;
  const finishField=()=>{check(field.length<=4096,'CSV field exceeds 4096 characters');row.push(field);check(row.length<=128,'CSV exceeds 128 columns');field='';closed=false;started=false;};
  const finishRow=()=>{finishField();rows.push(row);row=[];check(rows.length<=5001,'CSV exceeds 5,000 data rows');};
  for(let i=0;i<text.length;i++){
    const c=text[i];
    if(quoted){if(c==='"'){if(text[i+1]==='"'){field+='"';i++;}else{quoted=false;closed=true;}}else field+=c;continue;}
    if(c===','){finishField();continue;}
    if(c==='\n'||c==='\r'){if(c==='\r'&&text[i+1]==='\n')i++;finishRow();continue;}
    if(closed)fail('Unexpected character after closing quote');
    if(c==='"'){check(!started,'Unexpected quote in unquoted field');quoted=true;started=true;}
    else{field+=c;started=true;}
  }
  check(!quoted,'Unclosed quoted CSV field');if(started||closed||row.length)finishRow();
  check(rows.length>=2,'CSV needs a header and at least one data row');
  const width=rows[0].length;check(width>0&&rows.every(r=>r.length===width),'CSV rows must match the header column count');
  return rows;
}
export function mapCsv(profile:SourceProfile,csv:string):MappedRow[] {
  const [header,...rows]=parseCsv(csv),h=header.map(x=>x.trim());
  check(h.every(Boolean)&&new Set(h).size===h.length,'CSV header names must be nonempty and unique');
  const idx=Object.fromEntries(fields.map(f=>{const i=h.indexOf(profile.columns[f]);check(i>=0,'Missing mapped column: '+profile.columns[f]);return [f,i];})) as Record<Field,number>;
  const map=new Map(profile.mappings.map(m=>[m.tag,m.pointId]));
  return rows.map((r,i)=>{
    const row=i+2;
    try{
      const tag=string(r[idx.tag],'External tag'),externalEventId=string(r[idx.eventId],'Source event ID'),pointId=map.get(tag);
      check(pointId,'Unmapped external tag: '+tag);
      const raw=r[idx.value].trim();check(/^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?$/.test(raw),'Value must be a decimal number');
      const value=Number(raw);check(Number.isFinite(value),'Value must be finite');
      return {row,tag,externalEventId,input:{eventId:'src:'+digest(JSON.stringify([profile.id,externalEventId])),pointId:pointId!,timestamp:r[idx.timestamp].trim(),receivedAt:r[idx.receivedAt].trim(),value,unit:string(r[idx.unit],'Source unit')}};
    }catch(e){fail('CSV record '+row+': '+(e instanceof Error?e.message:String(e)));}
  });
}

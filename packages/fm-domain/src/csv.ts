import { FMError } from './fm.ts';
export const ASSET_HEADER=['LocationCode','Tag','Name','Category','Manufacturer','Model','Serial','Condition'];
export function csvRows(text:unknown):string[][]{
  if(typeof text!=='string'||Buffer.byteLength(text,'utf8')>512000)throw new FMError('VALIDATION','CSV must be UTF-8 text of at most 512 KB');
  const s=text.replace(/^\uFEFF/,''),rows:string[][]=[];let row:string[]=[],value='',quoted=false,closed=false;
  const endField=()=>{row.push(value);value='';closed=false;};
  const endRow=()=>{endField();if(row.some(x=>x!==''))rows.push(row);row=[];if(rows.length>501)throw new FMError('VALIDATION','Maximum 500 asset rows');};
  for(let i=0;i<s.length;i++){
    const ch=s[i];if(quoted){if(ch==='"'){if(s[i+1]==='"'){value+='"';i++}else{quoted=false;closed=true}}else value+=ch;continue}
    if(ch===',' ){endField();continue}
    if(ch==='\n'||ch==='\r'){if(ch==='\r'&&s[i+1]==='\n')i++;endRow();continue}
    if(closed)throw new FMError('VALIDATION','Unexpected text after closing quote');
    if(ch==='"'){if(value)throw new FMError('VALIDATION','Unexpected quote');quoted=true;continue}value+=ch;
  }
  if(quoted)throw new FMError('VALIDATION','Unclosed quoted field');
  if(value||row.length||closed)endRow();
  if(rows.length<2||rows[0].join(',')!==ASSET_HEADER.join(','))throw new FMError('VALIDATION','Expected asset import template headers and at least one row');
  return rows.slice(1);
}
// Spreadsheet exports neutralize formula-like text (not original stored values).
export function csvCell(v:unknown){let s=String(v??'');if(/^[\s]*[=+@-]/.test(s)||/^[\t\r\n]/.test(s))s="'"+s;return '"'+s.replaceAll('"','""')+'"'}
export function csvExport(headers:string[],rows:unknown[][]){return [headers.map(csvCell).join(','),...rows.map(r=>r.map(csvCell).join(','))].join('\r\n')+'\r\n'}

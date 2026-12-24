// Small CSV reader for the canonical HRIS template. Accepts CRLF, quoted
// fields and escaped double quotes. The server validates field contents,
// row limits, duplicate external IDs and tenant ownership independently.
export function parseHrisCsv(text) {
 if(typeof text!=='string'||text.length>28000)throw new Error('CSV must be text under 28,000 characters');
 text=text.replace(/^\uFEFF/,'');
 const rows=[];let row=[],field='',quoted=false,closed=false,started=false;
 const finishField=()=>{row.push(field);field='';closed=false;started=false};
 const finishRow=()=>{finishField();if(row.some(x=>x.trim()!==''))rows.push(row);row=[]};
 for(let i=0;i<text.length;i++){
  const c=text[i];
  if(quoted){
   if(c==='"'&&text[i+1]==='"'){field+='"';i++}
   else if(c==='"'){quoted=false;closed=true}
   else field+=c;
   continue;
  }
  if(c===','){finishField();continue}
  if(c==='\n'||c==='\r'){
   if(c==='\r'&&text[i+1]==='\n')i++;
   finishRow();continue;
  }
  if(closed)throw new Error('Unexpected character after quoted field');
  if(c==='"'){if(started)throw new Error('Unexpected quote in unquoted field');quoted=true;started=true;continue}
  field+=c;started=true;
 }
 if(quoted)throw new Error('Unterminated quoted CSV field');
 if(row.length||field.length||started||closed)finishRow();
 if(rows.length<2)throw new Error('CSV needs a header and at least one employee row');
 const fields=['externalId','name','department','site','status'],header=rows.shift().map(x=>x.trim().toLowerCase());
 if(header.length!==fields.length||new Set(header).size!==fields.length||fields.some(f=>!header.includes(f.toLowerCase())))
  throw new Error('Use exactly the headers: externalId, name, department, site, status');
 if(rows.length>100)throw new Error('Use at most 100 employee records per batch');
 return rows.map((r,i)=>{
  if(r.length!==header.length)throw new Error('Employee row '+(i+1)+' has the wrong number of columns');
  return Object.fromEntries(fields.map(f=>[f,r[header.indexOf(f.toLowerCase())]]));
 });
}

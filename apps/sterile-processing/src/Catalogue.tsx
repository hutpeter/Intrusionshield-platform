import {useState} from 'react'
import type {InstrumentType,CatalogueDetails} from '@intrusionshield/sterile-processing'
import {api,type Session} from './api'
import './catalogue.css'

const fields={category:'Category',subcategory:'Subcategory',catalogueNumber:'Catalogue number',barcode:'Barcode',udi:'UDI',photo:'Photo URL (HTTPS)',ifu:'Manufacturer IFU URL (HTTPS)',procedure:'Approved procedure references',maxCycles:'Maximum cycles',maintenance:'Maintenance requirements',cost:'Replacement cost and currency',life:'Expected useful life'}
const keys=Object.keys(fields) as (keyof CatalogueDetails)[]
const columns=['code','name','manufacturer','model',...keys,'active']
export function Catalogue({item,session,saved}:{item:InstrumentType;session:Session;saved:()=>void}){
 const [show,open]=useState(false),[error,setError]=useState(''),[busy,setBusy]=useState(false)
 const readOnly=!session.canWrite
 return <><button type="button" onClick={()=>open(true)}>Catalogue · v{item.version}{item.active===false?' · Inactive':''}</button>
 {show&&<div className="catOverlay"><form className="catDialog" role="dialog" aria-label="Instrument master catalogue" onSubmit={async e=>{
 e.preventDefault()
 if(readOnly||busy)return
 const f=new FormData(e.currentTarget)
 setBusy(true)
 try{
 await api.reviseType(session,{id:item.id,version:item.version,requestId:crypto.randomUUID(),name:f.get('name'),manufacturer:f.get('manufacturer'),model:f.get('model'),active:f.has('active'),catalogue:Object.fromEntries(keys.map(k=>[k,f.get(k)])),reason:f.get('reason')},new AbortController().signal)
 open(false);saved()
 }catch{setError('Change not saved. Check the fields and reload to verify the current version.')}finally{setBusy(false)}
 }}>
 <header><strong>{item.code} · Version {item.version}</strong> <button type="button" disabled={busy} onClick={()=>open(false)}>Close</button></header>
 <h2>Instrument master catalogue</h2>
 <fieldset disabled={readOnly||busy}>
 {(['name','manufacturer','model'] as const).map(k=><label key={k}>{k[0].toUpperCase()+k.slice(1)}<input name={k} defaultValue={item[k]} required={k==='name'} maxLength={200}/></label>)}
 <label><input type="checkbox" name="active" defaultChecked={item.active!==false}/> Active for new registrations</label>
 {keys.map(k=><label key={k}>{fields[k]}<input name={k} maxLength={350} defaultValue={item.catalogue?.[k]} pattern={k==='maxCycles'?'[1-9][0-9]{0,8}':k==='photo'||k==='ifu'?'https://.+':undefined}/></label>)}
 </fieldset>
 <p>Reference information only. Processing rules and service thresholds are set separately.</p>
 {['photo','ifu'].map(k=>{const url=item.catalogue?.[k as 'photo'|'ifu'];return url?.startsWith('https://')?<a key={k} href={url} target="_blank" rel="noreferrer">Open {k} ↗ </a>:null})}
 {!readOnly&&<label>Reason for change<input name="reason" required maxLength={300}/></label>}
 {error&&<p role="alert">{error}</p>}
 {!readOnly&&<button className="primary" disabled={busy}>Save revision</button>}
 <h3>Revision history</h3>
 {item.revisions?.map(r=><details key={r.previous.version}><summary>v{r.previous.version} · {r.reason} · {new Date(r.at).toLocaleString()}</summary><p>Changed by {r.actor}</p>
 {Object.entries({...r.previous,...r.previous.catalogue}).filter(([k])=>columns.includes(k)).map(([k,v])=><p key={k}>{k} · {String(v)}</p>)}</details>)}
 <small>Created {new Date(item.createdAt).toLocaleString()}</small>
 </form></div>}</>
}
export function Exchange({items,session,saved}:{items:InstrumentType[];session:Session;saved:()=>void}){
 const [message,report]=useState(''),[busy,setBusy]=useState(false)
 return <section className="panel catTools"><b>Instrument master catalogue</b>
 <button disabled={busy} onClick={async()=>{
 const x=await import('@e965/xlsx'),book=x.utils.book_new()
 const rows=items.map(i=>{const row:Record<string,unknown>={...i,...i.catalogue,active:i.active!==false};return columns.map(k=>String(row[k]??''))})
 x.utils.book_append_sheet(book,x.utils.aoa_to_sheet([columns,...rows]),'Types')
 x.writeFile(book,'Tiger-catalogue.xlsx')
 }}>Export Excel</button>
 {session.canWrite&&<label>Import new codes only <input type="file" accept=".xlsx" disabled={busy} onChange={async e=>{
 const file=e.target.files?.[0];e.target.value=''
 if(!file)return
 if(file.size>3000000)return report('Select an XLSX workbook under 3 MB.')
 setBusy(true)
 let added=0,skipped=0
 try{
 const x=await import('@e965/xlsx'),book=x.read(await file.arrayBuffer(),{sheetRows:502})
 const rows=x.utils.sheet_to_json<Record<string,string>>(book.Sheets[book.SheetNames[0]],{raw:false,defval:''})
 if(!rows.length||rows.length>500||rows.some(r=>!r.code?.trim()||!r.name?.trim()))throw Error()
 if(!confirm('Import '+rows.length+' rows? Existing codes will be skipped.'))return
 const codes=new Set(items.map(i=>i.code.toUpperCase()))
 for(const row of rows){
 const code=row.code.trim().toUpperCase()
 if(codes.has(code)){skipped++;continue}
 await api.createType(session,{requestId:crypto.randomUUID(),code,name:row.name,manufacturer:row.manufacturer||'',model:row.model||'',active:!['false','0','no'].includes(row.active?.toLowerCase()),catalogue:Object.fromEntries(keys.map(k=>[k,row[k]||'']))},new AbortController().signal)
 added++;codes.add(code)
 }
 report(added+' added · '+skipped+' skipped')
 }catch{report('Import stopped after '+added+' additions. Use the exported template, 1–500 rows, code and name required. Check row '+(added+skipped+2)+'.')}
 finally{setBusy(false);if(added)saved()}
 }}/></label>}<span role="status">{message}</span></section>
}

import { api, ApiError, type Session } from "./api";
import type { Language } from "./text";
import { seihText, notice, renderNotice, localError, apiNotice, seihCode, seihNumber, type SeihNotice, type SeihTextKey } from "./seih-text";
import type { ProfileRevision, ConnectionStatus } from "@intrusionshield/sterile-processing/seih-registry";
import { importReadOperations, type ReadOperation } from "@intrusionshield/sterile-processing/seih-openapi";
import { useEffect, useRef, useState } from "react";
import { demoSchema, demoMapping, demoRecords } from "@intrusionshield/sterile-processing/seih-demo";
import { previewTelemetry, validateConnectionDraft, schemaFields, exportSimulationProfile, importSimulationProfile, type ConnectionDraft } from "@intrusionshield/sterile-processing/seih-profile";
import type { Mapping, MachineProfile, TelemetrySample } from "@intrusionshield/sterile-processing/seih-telemetry";

const fields = Object.keys(demoMapping) as (keyof Mapping)[];
const scope = {tenantId:"simulation-only",facilityId:"simulation-only",equipmentId:"simulation-only"};
/** Synthetic replay only; scoped profile/diagnostic APIs never grant clinical release authority. */
export function SEIHWorkspace({session,language,onExpired}:{session:Session;language:Language;onExpired:()=>void}) {
  const t = (key: SeihTextKey, values?: SeihNotice["values"]) => seihText(language,key,values);
  const [name,setName] = useState("Example steam sterilizer");
  const [endpoint,setEndpoint] = useState("https://sterilizer.example.invalid/api/cycles");
  const [authentication,setAuthentication] = useState<ConnectionDraft["authentication"]>("none");
  const [schema,setSchema] = useState(demoSchema);
  const [records,setRecords] = useState(demoRecords);
  const [mapping,setMapping] = useState<Mapping>(demoMapping);
  const [temperatureUnit,setTemperatureUnit] = useState<MachineProfile["temperatureUnit"]>("C");
  const [pressureUnit,setPressureUnit] = useState<MachineProfile["pressureUnit"]>("kPa");
  const [validated,setValidated] = useState<TelemetrySample[]>([]);
  const [count,setCount] = useState(0);
  const [running,setRunning] = useState(false);
  const [message,setMessage] = useState<SeihNotice|null>(null);
  const [error,setError] = useState<SeihNotice|null>(null);
  const [profileText,setProfileText] = useState("");
  const [version,setVersion] = useState(1);
  const [speed,setSpeed] = useState(750);
  const [apiDefinition,setApiDefinition] = useState("");
  const [operations,setOperations] = useState<ReadOperation[]>([]);
  const [operationWarnings,setOperationWarnings] = useState<string[]>([]);
  const [selectedOperation,setSelectedOperation] = useState("");
  const [saved,setSaved] = useState<ProfileRevision[]>([]);
  const [equipment,setEquipment] = useState<{id:string;code:string;name:string}[]>([]);
  const [equipmentId,setEquipmentId] = useState("");
  const [connection,setConnection] = useState<ConnectionStatus|null>(null);
  const [loaded,setLoaded] = useState<ProfileRevision|null>(null);
  const [registryBusy,setRegistryBusy] = useState(false);
  const [registryMessage,setRegistryMessage] = useState<SeihNotice|null>(null);
  const pending=useRef<AbortController|null>(null);
  useEffect(()=>()=>pending.current?.abort(),[]);
  async function registryAction(action:(signal:AbortSignal)=>Promise<void>) {
    if(pending.current) return;
    const controller=new AbortController();pending.current=controller;setRegistryBusy(true);setRegistryMessage(null);
    try {await action(controller.signal);}
    catch(e){if(!controller.signal.aborted){if(e instanceof ApiError && e.status===401) onExpired();else setRegistryMessage(e instanceof ApiError ? apiNotice(e.code) : localError(e,"registryFailed"));}}
    finally {if(!controller.signal.aborted){pending.current=null;setRegistryBusy(false);}}
  }
  function refreshRegistry() {void registryAction(async signal=>{
    const items=await api.seihProfiles(session,signal);
    if(!signal.aborted){setSaved(items);setRegistryMessage(notice("historyLoaded"));}
  });}
  function loadRevision(item:ProfileRevision) {
    invalidate();
    try {const d=importSimulationProfile(item.configuration);setName(d.profile.id);setVersion(d.profile.version);setMapping(d.profile.mapping);setTemperatureUnit(d.profile.temperatureUnit);setPressureUnit(d.profile.pressureUnit);setEndpoint(d.connection.endpoint);setAuthentication(d.connection.authentication);setSchema(d.schema);setRecords("[]");setLoaded(item);setRegistryMessage(notice("revisionLoaded"));}
    catch {setRegistryMessage(notice("loadFailed"));}
  }
  function saveRevision() {
    void registryAction(async signal=>{
      const configuration=exportSimulationProfile({format:"tiger-seih-profile-v1",profile,connection:{endpoint,authentication},schema});
      const expected=loaded?.id===profile.id ? loaded.version : 0;
      const item=await api.seihSave(session,configuration,expected,signal);
      if(!signal.aborted){setLoaded(item);setVersion(item.version);setSaved(old=>[item,...old.filter(r=>r.id!==item.id||r.version!==item.version)]);invalidate();setRegistryMessage(notice("saved",{version:item.version}));}
    });
  }
  function refreshEquipment() {void registryAction(async signal=>{
    const items=await api.allEquipment(session,signal);
    if(!signal.aborted){setEquipment(items);setEquipmentId("");setConnection(null);setRegistryMessage(notice("equipmentLoaded"));}
  });}
  function bindEquipment() {
    if(!loaded||!equipmentId) return;
    const revision=loaded;
    void registryAction(async signal=>{
      await api.seihBind(session,equipmentId,revision.id,revision.version,signal);
      if(!signal.aborted){setConnection(null);setRegistryMessage(notice("assigned"));}
    });
  }
  function checkConnection(run:boolean) {
    if(!equipmentId)return;
    const id=equipmentId;
    void registryAction(async signal=>{
      const result=run?await api.seihCheck(session,id,signal):await api.seihStatus(session,id,signal);
      if(!signal.aborted){setConnection(result);setRegistryMessage(notice(result?"statusLoaded":"noCheck"));}
    });
  }
  function inspectDefinition() {
    invalidate();
    setOperations([]);setOperationWarnings([]);setSelectedOperation("");
    try {
      const result=importReadOperations(apiDefinition);
      setOperations(result.operations);setOperationWarnings(result.warnings);
      setMessage(notice("operationsFound",{count:result.operations.length}));
    } catch(e) {setError(localError(e,"invalidOpenapi"));}
  }
  function chooseOperation(value:string) {
    invalidate();setSelectedOperation(value);
    if(value==="") return;
    const operation=operations[Number(value)];
    if(!operation) return;
    setSchema(operation.schema);
    setRecords("[]");
    setMessage(notice("operationSelected"));
  }
  let choices: ReturnType<typeof schemaFields> = [];
  try {choices=schemaFields(schema);} catch { /* Invalid schema remains editable. */ }
  const profile = {id:name.trim(),version,mapping,temperatureUnit,pressureUnit};
  function exportProfile() {
    try {setProfileText(exportSimulationProfile({format:"tiger-seih-profile-v1",profile,connection:{endpoint,authentication},schema}));setError(null);setMessage(notice("exported"));} catch(e) {setError(localError(e,"exportFailed"));}
  }
  function importProfile() {
    invalidate();setLoaded(null);
    try {const d=importSimulationProfile(profileText);setName(d.profile.id);setVersion(d.profile.version);setMapping(d.profile.mapping);setTemperatureUnit(d.profile.temperatureUnit);setPressureUnit(d.profile.pressureUnit);setEndpoint(d.connection.endpoint);setAuthentication(d.connection.authentication);setSchema(d.schema);setRecords("[]");setMessage(notice("imported"));} catch(e) {setError(localError(e,"importFailed"));}
  }
  function invalidate() {setRunning(false);setValidated([]);setCount(0);setMessage(null);setError(null);}
  function restoreExample() {
    invalidate();
    setName("Example steam sterilizer");
    setEndpoint("https://sterilizer.example.invalid/api/cycles");
    setAuthentication("none");setSchema(demoSchema);setRecords(demoRecords);
    setMapping(demoMapping);setTemperatureUnit("C");setPressureUnit("kPa");setVersion(1);
    setLoaded(null);setProfileText("");setApiDefinition("");setOperations([]);
    setOperationWarnings([]);setSelectedOperation("");setConnection(null);
    setRegistryMessage(null);setMessage(notice("restored"));
  }
  function validate() {
    invalidate();
    try {
      validateConnectionDraft({endpoint,authentication});
      exportSimulationProfile({format:"tiger-seih-profile-v1",profile,connection:{endpoint,authentication},schema});
      const samples = previewTelemetry(profile,scope,schema,records);
      setValidated(samples);
      setMessage(notice("validated",{count:samples.length}));
    } catch(e) {setError(localError(e,"validationFailed"));}
  }
  useEffect(()=>{
    if (!running) return;
    if (count>=validated.length) {setRunning(false);setMessage(notice("finished"));return;}
    const timer=window.setTimeout(()=>setCount(c=>c+1),speed);
    return ()=>window.clearTimeout(timer);
  },[running,count,validated,speed]);
  const visible=validated.slice(0,count);
  const latest=visible.at(-1);
  return <section aria-label={t("region")}>
    <div className="page-heading"><div><h1>{t("title")}</h1></div></div>
    <p role="status">{t("simulation")}</p>
    <button type="button" disabled={registryBusy} onClick={restoreExample}>{t("restore")}</button>
    {session.canReadSeih===true && <fieldset disabled={registryBusy}>
      <legend>{t("registry")}</legend>
      <button type="button" onClick={refreshRegistry}>{t("loadProfiles")}</button>
      <ul>{saved.map(item=><li key={JSON.stringify([item.id,item.version])}><button type="button" onClick={()=>loadRevision(item)}>{item.id} · {t("revision")} {item.version}</button></li>)}</ul>
      {loaded && <p>{t("selectedRevision",{id:loaded.id,version:loaded.version})}</p>}
      <button type="button" onClick={()=>{setLoaded(null);setRegistryMessage(notice("newMode"));}}>{t("newProfile")}</button>
      {session.canManageSeih===true && <>
        <button type="button" onClick={saveRevision}>{t("save")}</button>
        <button type="button" onClick={refreshEquipment}>{t("loadEquipment")}</button>
        <label>{t("equipment")}<select value={equipmentId} onChange={e=>{setEquipmentId(e.target.value);setConnection(null);}}><option value="">{t("selectEquipment")}</option>{equipment.map(e=><option key={e.id} value={e.id}>{e.code} · {e.name}</option>)}</select></label>
        <button type="button" disabled={!loaded||!equipmentId} onClick={bindEquipment}>{t("assign")}</button>
        <p>{t("assignHelp")}</p>
        <button type="button" disabled={!equipmentId} onClick={()=>checkConnection(false)}>{t("refreshConnection")}</button>
        <button type="button" disabled={!equipmentId} onClick={()=>checkConnection(true)}>{t("checkConnection")}</button>
        <p>{t("connectionHelp")}</p>
        {connection && <dl>
          <dt>{t("connectionResult")}</dt><dd>{seihCode(language,"status",connection.status)}</dd>
          <dt>{t("checkedAt")}</dt><dd>{connection.checkedAt}</dd>
          <dt>{t("profileRevision")}</dt><dd>{connection.profileId} / {connection.profileVersion}</dd>
          <dt>{t("duration")}</dt><dd>{connection.durationMs} ms</dd>
          <dt>{t("validatedSamples")}</dt><dd>{connection.sampleCount}</dd>
          {connection.failure && <><dt>{t("failureCategory")}</dt><dd>{seihCode(language,"failure",connection.failure)}</dd></>}
          {connection.pressureReference && <><dt>{t("pressureReference")}</dt><dd>{seihCode(language,"reference",connection.pressureReference)}</dd></>}
        </dl>}
      </>}
      {registryMessage && <p role="status">{renderNotice(language,registryMessage)}</p>}
    </fieldset>}
    <fieldset disabled={registryBusy}>
      <legend>{t("profileApi")}</legend>
      <label>{t("profileName")}<input value={name} maxLength={200} onChange={e=>{invalidate();setName(e.target.value);}} /></label>
      <label>{t("profileVersion")}<input type="number" min={1} step={1} value={version} onChange={e=>{invalidate();setVersion(Number(e.target.value));}} /></label>
      <label>{t("endpoint")}<input type="url" value={endpoint} maxLength={2048} onChange={e=>{invalidate();setEndpoint(e.target.value);}} /></label>
      <label>{t("authentication")}<select value={authentication} onChange={e=>{invalidate();setAuthentication(e.target.value as ConnectionDraft["authentication"]);}}><option value="none">{t("none")}</option><option value="api-key">{t("apiKey")}</option><option value="bearer">{t("bearer")}</option></select></label>
      <p>{t("credentialsHelp")}</p>
    </fieldset>
    <fieldset disabled={registryBusy}>
      <legend>{t("schemaSample")}</legend>
      <label>{t("openapi")}<textarea rows={8} maxLength={262144} value={apiDefinition} onChange={e=>{invalidate();setApiDefinition(e.target.value);setOperations([]);setOperationWarnings([]);setSelectedOperation("");}} /></label>
      <button type="button" onClick={inspectDefinition}>{t("discover")}</button>
      {operations.length>0 && <label>{t("responseOperation")}<select value={selectedOperation} onChange={e=>chooseOperation(e.target.value)}>
        <option value="">{t("selectResponse")}</option>
        {operations.map((o,i)=><option key={i} value={String(i)}>GET {o.path} · {o.status} · {seihCode(language,"shape",o.responseShape)}</option>)}
      </select></label>}
      {operationWarnings.length>0 && <details><summary>{t("unsupportedResponses",{count:operationWarnings.length})}</summary><ul>{operationWarnings.map((warning,i)=><li key={i}><span> {t("warningDetail")}: </span><code>{warning}</code></li>)}</ul></details>}
      <p>{t("addressesHelp")}</p>
      <label>{t("schema")}<textarea rows={12} maxLength={65536} value={schema} onChange={e=>{invalidate();setSchema(e.target.value);}} /></label>
      <label>{t("sample")}<textarea rows={12} maxLength={262144} value={records} onChange={e=>{invalidate();setRecords(e.target.value);}} /></label>
    </fieldset>
    <fieldset disabled={registryBusy}>
      <legend>{t("mapFields")}</legend>
      {fields.map(field=>{
        const numeric=field==="temperatureC" || field==="pressureKPa";
        const options=choices.filter(c=>numeric ? c.type==="number" || c.type==="integer" : c.type==="string");
        return <label key={field}>{seihCode(language,"field",field)}<select value={mapping[field]} onChange={e=>{invalidate();setMapping(m=>({...m,[field]:e.target.value}));}}>
          <option value="">{t("selectSource")}</option>
          {mapping[field] && !options.some(o=>o.path===mapping[field]) && <option value={mapping[field]} disabled>{mapping[field]} ({t("incompatible")})</option>}
          {options.map(o=><option key={o.path} value={o.path}>{o.path} ({seihCode(language,"schema",o.type)})</option>)}
        </select></label>;
      })}
      <label>{t("sourceTemperature")}<select value={temperatureUnit} onChange={e=>{invalidate();setTemperatureUnit(e.target.value as MachineProfile["temperatureUnit"]);}}><option>C</option><option>F</option></select></label>
      <label>{t("sourcePressure")}<select value={pressureUnit} onChange={e=>{invalidate();setPressureUnit(e.target.value as MachineProfile["pressureUnit"]);}}><option>kPa</option><option>bar</option><option>Pa</option></select></label>
    </fieldset>
    <fieldset disabled={registryBusy}>
      <legend>{t("portable")}</legend>
      <button type="button" onClick={exportProfile}>{t("export")}</button>
      <label>{t("portableJson")}<textarea rows={8} maxLength={150000} value={profileText} onChange={e=>setProfileText(e.target.value)} /></label>
      <button type="button" onClick={importProfile}>{t("import")}</button>
      <p>{t("portableHelp")}</p>
    </fieldset>
    <button type="button" onClick={validate}>{t("validate")}</button>
    {error && <p role="alert">{renderNotice(language,error)}</p>}
    {message && <p role="status">{renderNotice(language,message)}</p>}
    <fieldset>
      <legend>{t("stream")}</legend>
      <button type="button" disabled={!validated.length||running} onClick={()=>{setCount(0);setRunning(true);setMessage(notice("replaying"));}}>{t("start")}</button>
      <button type="button" disabled={!running} onClick={()=>{setRunning(false);setMessage(notice("paused"));}}>{t("stop")}</button>
      <label>{t("speed")}<select value={speed} onChange={e=>setSpeed(Number(e.target.value))}><option value={1500}>{t("slow")}</option><option value={750}>{t("normal")}</option><option value={250}>{t("fast")}</option></select></label>
      <p>{t("received",{count,total:validated.length})}</p>
      {latest && <p>{t("latest",{temperature:seihNumber(language,latest.temperatureC),pressure:seihNumber(language,latest.pressureKPa),phase:seihCode(language,"phase",latest.phase)})}</p>}
      {visible.length>0 && <div>
        <TelemetryChart title={t("tempChart")} language={language} values={visible.map(s=>s.temperatureC)} />
        <TelemetryChart title={t("pressureChart")} language={language} values={visible.map(s=>s.pressureKPa)} />
      </div>}
      <table><caption>{t("caption")}</caption><thead><tr><th>{t("time")}</th><th>{t("cycle")}</th><th>{t("phase")}</th><th>°C</th><th>kPa</th></tr></thead><tbody>{visible.map((sample,i)=><tr key={i}><td>{sample.timestamp}</td><td>{sample.cycleReference}</td><td>{seihCode(language,"phase",sample.phase)}</td><td>{seihNumber(language,sample.temperatureC)}</td><td>{seihNumber(language,sample.pressureKPa)}</td></tr>)}</tbody></table>
    </fieldset>
  </section>;
}

function TelemetryChart({title,values,language}:{title:string;values:number[];language:Language}) {
  const low=Math.min(...values),high=Math.max(...values);
  const scale=Math.max(Math.abs(low),Math.abs(high),1);
  const min=low/scale,max=high/scale,range=max-min || 1;
  const points=values.map((v,i)=>[35+ i/Math.max(1,values.length-1)*330,105-(v/scale-min)/range*80] as const);
  return <figure>
    <figcaption>{seihText(language,"chartCaption",{title,min:seihNumber(language,low),max:seihNumber(language,high)})}</figcaption>
    <svg viewBox="0 0 400 130" width="100%" role="img" aria-label={seihText(language,"chartAria",{title})}>
      <path d="M35 15 V105 H375" stroke="currentColor" fill="none" opacity={0.5}/>
      <polyline points={points.map(p=>p.join(",")).join(" ")} stroke="#a21d45" strokeWidth="2" fill="none"/>
      {points.map(([x,y],i)=><circle key={i} cx={x} cy={y} r="2.5" fill="#a21d45"/>)}
      <text x="35" y="124" fontSize="10" fill="currentColor">1</text>
      <text x="365" y="124" fontSize="10" fill="currentColor">{values.length}</text>
    </svg>
  </figure>;
}

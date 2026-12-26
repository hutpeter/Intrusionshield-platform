import { api, ApiError, type Session } from "./api";
import type { ProfileRevision, ConnectionStatus } from "@intrusionshield/sterile-processing/seih-registry";
import { importReadOperations, type ReadOperation } from "@intrusionshield/sterile-processing/seih-openapi";
import { useEffect, useRef, useState } from "react";
import { demoSchema, demoMapping, demoRecords } from "@intrusionshield/sterile-processing/seih-demo";
import { previewTelemetry, validateConnectionDraft, schemaFields, exportSimulationProfile, importSimulationProfile, type ConnectionDraft } from "@intrusionshield/sterile-processing/seih-profile";
import type { Mapping, MachineProfile, TelemetrySample } from "@intrusionshield/sterile-processing/seih-telemetry";

const fields = Object.keys(demoMapping) as (keyof Mapping)[];
const scope = {tenantId:"simulation-only",facilityId:"simulation-only",equipmentId:"simulation-only"};
/** Synthetic replay only; scoped profile/diagnostic APIs never grant clinical release authority. */
export function SEIHWorkspace({session,onExpired}:{session:Session;onExpired:()=>void}) {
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
  const [message,setMessage] = useState("");
  const [error,setError] = useState("");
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
  const [registryMessage,setRegistryMessage] = useState("");
  const pending=useRef<AbortController|null>(null);
  useEffect(()=>()=>pending.current?.abort(),[]);
  async function registryAction(action:(signal:AbortSignal)=>Promise<void>) {
    if(pending.current) return;
    const controller=new AbortController();pending.current=controller;setRegistryBusy(true);setRegistryMessage("");
    try {await action(controller.signal);}
    catch(e){if(!controller.signal.aborted){if(e instanceof ApiError && e.status===401) onExpired();else setRegistryMessage(e instanceof ApiError ? e.code : "Registry operation failed");}}
    finally {if(!controller.signal.aborted){pending.current=null;setRegistryBusy(false);}}
  }
  function refreshRegistry() {void registryAction(async signal=>{
    const items=await api.seihProfiles(session,signal);
    if(!signal.aborted){setSaved(items);setRegistryMessage("Profile history loaded.");}
  });}
  function loadRevision(item:ProfileRevision) {
    invalidate();
    try {const d=importSimulationProfile(item.configuration);setName(d.profile.id);setVersion(d.profile.version);setMapping(d.profile.mapping);setTemperatureUnit(d.profile.temperatureUnit);setPressureUnit(d.profile.pressureUnit);setEndpoint(d.connection.endpoint);setAuthentication(d.connection.authentication);setSchema(d.schema);setRecords("[]");setLoaded(item);setRegistryMessage("Saved revision loaded. Supply sample records before replay.");}
    catch {setRegistryMessage("Stored configuration could not be loaded.");}
  }
  function saveRevision() {
    void registryAction(async signal=>{
      const configuration=exportSimulationProfile({format:"tiger-seih-profile-v1",profile,connection:{endpoint,authentication},schema});
      const expected=loaded?.id===profile.id ? loaded.version : 0;
      const item=await api.seihSave(session,configuration,expected,signal);
      if(!signal.aborted){setLoaded(item);setVersion(item.version);setSaved(old=>[item,...old.filter(r=>r.id!==item.id||r.version!==item.version)]);invalidate();setRegistryMessage("Profile revision "+item.version+" saved.");}
    });
  }
  function refreshEquipment() {void registryAction(async signal=>{
    const items=await api.allEquipment(session,signal);
    if(!signal.aborted){setEquipment(items);setEquipmentId("");setConnection(null);setRegistryMessage("Equipment loaded.");}
  });}
  function bindEquipment() {
    if(!loaded||!equipmentId) return;
    const revision=loaded;
    void registryAction(async signal=>{
      await api.seihBind(session,equipmentId,revision.id,revision.version,signal);
      if(!signal.aborted){setConnection(null);setRegistryMessage("Saved profile revision assigned. No machine connection activated.");}
    });
  }
  function checkConnection(run:boolean) {
    if(!equipmentId)return;
    const id=equipmentId;
    void registryAction(async signal=>{
      const result=run?await api.seihCheck(session,id,signal):await api.seihStatus(session,id,signal);
      if(!signal.aborted){setConnection(result);setRegistryMessage(result?"Connection status loaded.":"No connection check recorded.");}
    });
  }
  function inspectDefinition() {
    invalidate();
    setOperations([]);setOperationWarnings([]);setSelectedOperation("");
    try {
      const result=importReadOperations(apiDefinition);
      setOperations(result.operations);setOperationWarnings(result.warnings);
      setMessage(result.operations.length+" supported GET response definitions found. No API contacted.");
    } catch(e) {setError(e instanceof Error?e.message:"Import failed");}
  }
  function chooseOperation(value:string) {
    invalidate();setSelectedOperation(value);
    if(value==="") return;
    const operation=operations[Number(value)];
    if(!operation) return;
    setSchema(operation.schema);
    setRecords("[]");
    setMessage("Response schema selected. Confirm endpoint, mapping and sample records before validation.");
  }
  let choices: ReturnType<typeof schemaFields> = [];
  try {choices=schemaFields(schema);} catch { /* Invalid schema remains editable. */ }
  const profile = {id:name.trim(),version,mapping,temperatureUnit,pressureUnit};
  function exportProfile() {
    try {setProfileText(exportSimulationProfile({format:"tiger-seih-profile-v1",profile,connection:{endpoint,authentication},schema}));setError("");setMessage("Configuration exported. Copy it to reuse with another simulation.");} catch(e) {setError(e instanceof Error ? e.message : "Export failed");}
  }
  function importProfile() {
    invalidate();setLoaded(null);
    try {const d=importSimulationProfile(profileText);setName(d.profile.id);setVersion(d.profile.version);setMapping(d.profile.mapping);setTemperatureUnit(d.profile.temperatureUnit);setPressureUnit(d.profile.pressureUnit);setEndpoint(d.connection.endpoint);setAuthentication(d.connection.authentication);setSchema(d.schema);setRecords("[]");setMessage("Profile imported. Supply sample records and validate before replay.");} catch(e) {setError(e instanceof Error ? e.message : "Import failed");}
  }
  function invalidate() {setRunning(false);setValidated([]);setCount(0);setMessage("");setError("");}
  function restoreExample() {
    invalidate();
    setName("Example steam sterilizer");
    setEndpoint("https://sterilizer.example.invalid/api/cycles");
    setAuthentication("none");setSchema(demoSchema);setRecords(demoRecords);
    setMapping(demoMapping);setTemperatureUnit("C");setPressureUnit("kPa");setVersion(1);
    setLoaded(null);setProfileText("");setApiDefinition("");setOperations([]);
    setOperationWarnings([]);setSelectedOperation("");setConnection(null);
    setRegistryMessage("");setMessage("Fictional demonstration data restored. Validate and replay to inspect the stream.");
  }
  function validate() {
    invalidate();
    try {
      validateConnectionDraft({endpoint,authentication});
      exportSimulationProfile({format:"tiger-seih-profile-v1",profile,connection:{endpoint,authentication},schema});
      const samples = previewTelemetry(profile,scope,schema,records);
      setValidated(samples);
      setMessage(samples.length+" records validated. No network request was made.");
    } catch(e) {setError(e instanceof Error ? e.message : "Validation failed");}
  }
  useEffect(()=>{
    if (!running) return;
    if (count>=validated.length) {setRunning(false);setMessage("Simulation finished. No clinical evidence was created.");return;}
    const timer=window.setTimeout(()=>setCount(c=>c+1),speed);
    return ()=>window.clearTimeout(timer);
  },[running,count,validated,speed]);
  const visible=validated.slice(0,count);
  const latest=visible.at(-1);
  return <section aria-label="Sterilization Equipment Integration Hub">
    <div className="page-heading"><div><h1>Equipment Integration Hub</h1></div></div>
    <p role="status">SIMULATION ONLY — no machine connection, clinical validation or release authority.</p>
    <button type="button" disabled={registryBusy} onClick={restoreExample}>Restore fictional example</button>
    {session.canReadSeih===true && <fieldset disabled={registryBusy}>
      <legend>Central machine profile registry</legend>
      <button type="button" onClick={refreshRegistry}>Load saved profiles</button>
      <ul>{saved.map(item=><li key={JSON.stringify([item.id,item.version])}><button type="button" onClick={()=>loadRevision(item)}>{item.id} · revision {item.version}</button></li>)}</ul>
      {loaded && <p>Selected saved revision: {loaded.id} / {loaded.version}</p>}
      <button type="button" onClick={()=>{setLoaded(null);setRegistryMessage("New profile mode. Enter a unique name.");}}>New profile mode</button>
      {session.canManageSeih===true && <>
        <button type="button" onClick={saveRevision}>Save configuration revision</button>
        <button type="button" onClick={refreshEquipment}>Load registered equipment</button>
        <label>Equipment<select value={equipmentId} onChange={e=>{setEquipmentId(e.target.value);setConnection(null);}}><option value="">Select equipment</option>{equipment.map(e=><option key={e.id} value={e.id}>{e.code} · {e.name}</option>)}</select></label>
        <button type="button" disabled={!loaded||!equipmentId} onClick={bindEquipment}>Assign selected saved revision</button>
        <p>Assignment uses the selected persisted revision, not unsaved editor changes.</p>
        <button type="button" disabled={!equipmentId} onClick={()=>checkConnection(false)}>Refresh connection status</button>
        <button type="button" disabled={!equipmentId} onClick={()=>checkConnection(true)}>Check connection</button>
        <p>Live access requires separate deployment approval. Preview checks report disabled.</p>
        {connection && <dl>
          <dt>Connection result</dt><dd>{connection.status}</dd>
          <dt>Checked at (UTC)</dt><dd>{connection.checkedAt}</dd>
          <dt>Profile revision</dt><dd>{connection.profileId} / {connection.profileVersion}</dd>
          <dt>Duration</dt><dd>{connection.durationMs} ms</dd>
          <dt>Validated samples</dt><dd>{connection.sampleCount}</dd>
          {connection.failure && <><dt>Failure category</dt><dd>{connection.failure}</dd></>}
          {connection.pressureReference && <><dt>Pressure reference</dt><dd>{connection.pressureReference}</dd></>}
        </dl>}
      </>}
      {registryMessage && <p role="status">{registryMessage}</p>}
    </fieldset>}
    <fieldset disabled={registryBusy}>
      <legend>1. Machine profile and API</legend>
      <label>Machine type / profile name<input value={name} maxLength={200} onChange={e=>{invalidate();setName(e.target.value);}} /></label>
      <label>Profile version<input type="number" min={1} step={1} value={version} onChange={e=>{invalidate();setVersion(Number(e.target.value));}} /></label>
      <label>HTTPS API endpoint<input type="url" value={endpoint} maxLength={2048} onChange={e=>{invalidate();setEndpoint(e.target.value);}} /></label>
      <label>Authentication method<select value={authentication} onChange={e=>{invalidate();setAuthentication(e.target.value as ConnectionDraft["authentication"]);}}><option value="none">None</option><option value="api-key">API key</option><option value="bearer">Bearer token</option></select></label>
      <p>Credentials are not collected in this preview. Endpoint validation checks syntax only.</p>
    </fieldset>
    <fieldset disabled={registryBusy}>
      <legend>2. Response schema and sample JSON</legend>
      <label>OpenAPI 3.0 / 3.1 definition (optional JSON)<textarea rows={8} maxLength={262144} value={apiDefinition} onChange={e=>{invalidate();setApiDefinition(e.target.value);setOperations([]);setOperationWarnings([]);setSelectedOperation("");}} /></label>
      <button type="button" onClick={inspectDefinition}>Discover read-only API operations</button>
      {operations.length>0 && <label>Response operation<select value={selectedOperation} onChange={e=>chooseOperation(e.target.value)}>
        <option value="">Select GET response</option>
        {operations.map((o,i)=><option key={i} value={String(i)}>GET {o.path} · {o.status} · {o.responseShape}</option>)}
      </select></label>}
      {operationWarnings.length>0 && <details><summary>Unsupported responses ({operationWarnings.length})</summary><ul>{operationWarnings.map((warning,i)=><li key={i}>{warning}</li>)}</ul></details>}
      <p>Imported server addresses are not trusted or contacted. Enter the approved API endpoint separately.</p>
      <label>JSON Schema (supported subset)<textarea rows={12} maxLength={65536} value={schema} onChange={e=>{invalidate();setSchema(e.target.value);}} /></label>
      <label>Sample response records (JSON array)<textarea rows={12} maxLength={262144} value={records} onChange={e=>{invalidate();setRecords(e.target.value);}} /></label>
    </fieldset>
    <fieldset disabled={registryBusy}>
      <legend>3. Map vendor fields to Tiger</legend>
      {fields.map(field=>{
        const numeric=field==="temperatureC" || field==="pressureKPa";
        const options=choices.filter(c=>numeric ? c.type==="number" || c.type==="integer" : c.type==="string");
        return <label key={field}>{field}<select value={mapping[field]} onChange={e=>{invalidate();setMapping(m=>({...m,[field]:e.target.value}));}}>
          <option value="">Select source field</option>
          {mapping[field] && !options.some(o=>o.path===mapping[field]) && <option value={mapping[field]} disabled>{mapping[field]} (incompatible)</option>}
          {options.map(o=><option key={o.path} value={o.path}>{o.path} ({o.type})</option>)}
        </select></label>;
      })}
      <label>Source temperature unit<select value={temperatureUnit} onChange={e=>{invalidate();setTemperatureUnit(e.target.value as MachineProfile["temperatureUnit"]);}}><option>C</option><option>F</option></select></label>
      <label>Source pressure unit<select value={pressureUnit} onChange={e=>{invalidate();setPressureUnit(e.target.value as MachineProfile["pressureUnit"]);}}><option>kPa</option><option>bar</option><option>Pa</option></select></label>
    </fieldset>
    <fieldset disabled={registryBusy}>
      <legend>Reusable simulation profile</legend>
      <button type="button" onClick={exportProfile}>Export configuration</button>
      <label>Portable profile JSON<textarea rows={8} maxLength={150000} value={profileText} onChange={e=>setProfileText(e.target.value)} /></label>
      <button type="button" onClick={importProfile}>Import configuration</button>
      <p>Copy and save the exported configuration outside Tiger. Sample records and credentials are not included.</p>
    </fieldset>
    <button type="button" onClick={validate}>Validate sample and mapping</button>
    {error && <p role="alert">{error}</p>}
    {message && <p role="status">{message}</p>}
    <fieldset>
      <legend>4. Telemetry stream — simulated</legend>
      <button type="button" disabled={!validated.length||running} onClick={()=>{setCount(0);setRunning(true);setMessage("Replaying synthetic records.");}}>Start replay</button>
      <button type="button" disabled={!running} onClick={()=>{setRunning(false);setMessage("Replay paused.");}}>Stop</button>
      <label>Replay speed<select value={speed} onChange={e=>setSpeed(Number(e.target.value))}><option value={1500}>Slow</option><option value={750}>Normal</option><option value={250}>Fast</option></select></label>
      <p>Received {count} / {validated.length} validated samples</p>
      {latest && <p>Latest: {latest.temperatureC.toFixed(1)} °C · {latest.pressureKPa.toFixed(1)} kPa · {latest.phase}</p>}
      {visible.length>0 && <div>
        <TelemetryChart title="Temperature (°C)" values={visible.map(s=>s.temperatureC)} />
        <TelemetryChart title="Pressure (kPa)" values={visible.map(s=>s.pressureKPa)} />
      </div>}
      <table><caption>Simulated telemetry, not clinical evidence</caption><thead><tr><th>Time (UTC)</th><th>Cycle</th><th>Phase</th><th>°C</th><th>kPa</th></tr></thead><tbody>{visible.map((sample,i)=><tr key={i}><td>{sample.timestamp}</td><td>{sample.cycleReference}</td><td>{sample.phase}</td><td>{sample.temperatureC.toFixed(1)}</td><td>{sample.pressureKPa.toFixed(1)}</td></tr>)}</tbody></table>
    </fieldset>
  </section>;
}

function TelemetryChart({title,values}:{title:string;values:number[]}) {
  const low=Math.min(...values),high=Math.max(...values);
  const scale=Math.max(Math.abs(low),Math.abs(high),1);
  const min=low/scale,max=high/scale,range=max-min || 1;
  const points=values.map((v,i)=>[35+ i/Math.max(1,values.length-1)*330,105-(v/scale-min)/range*80] as const);
  return <figure>
    <figcaption>{title} · sample order · min {low.toFixed(1)}, max {high.toFixed(1)}</figcaption>
    <svg viewBox="0 0 400 130" width="100%" role="img" aria-label={title+" trend by sample order"}>
      <path d="M35 15 V105 H375" stroke="currentColor" fill="none" opacity={0.5}/>
      <polyline points={points.map(p=>p.join(",")).join(" ")} stroke="#a21d45" strokeWidth="2" fill="none"/>
      {points.map(([x,y],i)=><circle key={i} cx={x} cy={y} r="2.5" fill="#a21d45"/>)}
      <text x="35" y="124" fontSize="10" fill="currentColor">1</text>
      <text x="365" y="124" fontSize="10" fill="currentColor">{values.length}</text>
    </svg>
  </figure>;
}

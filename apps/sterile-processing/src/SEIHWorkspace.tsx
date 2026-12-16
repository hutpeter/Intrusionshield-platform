import { useEffect, useState } from "react";
import { demoSchema, demoMapping, demoRecords } from "@intrusionshield/sterile-processing/seih-demo";
import { previewTelemetry, validateConnectionDraft, type ConnectionDraft } from "@intrusionshield/sterile-processing/seih-profile";
import type { Mapping, MachineProfile, TelemetrySample } from "@intrusionshield/sterile-processing/seih-telemetry";

const fields = Object.keys(demoMapping) as (keyof Mapping)[];
const scope = {tenantId:"simulation-only",facilityId:"simulation-only",equipmentId:"simulation-only"};
/** Local-only sandbox. No network, credentials, storage or clinical workflow writes. */
export function SEIHWorkspace() {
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
  function invalidate() {setRunning(false);setValidated([]);setCount(0);setMessage("");setError("");}
  function validate() {
    invalidate();
    try {
      validateConnectionDraft({endpoint,authentication});
      const samples = previewTelemetry({id:name.trim(),version:1,mapping,temperatureUnit,pressureUnit},scope,schema,records);
      setValidated(samples);
      setMessage(samples.length+" records validated. No network request was made.");
    } catch(e) {setError(e instanceof Error ? e.message : "Validation failed");}
  }
  useEffect(()=>{
    if (!running) return;
    if (count>=validated.length) {setRunning(false);setMessage("Simulation finished. No clinical evidence was created.");return;}
    const timer=window.setTimeout(()=>setCount(c=>c+1),750);
    return ()=>window.clearTimeout(timer);
  },[running,count,validated]);
  const visible=validated.slice(0,count);
  const latest=visible.at(-1);
  return <section aria-label="Sterilization Equipment Integration Hub">
    <h2>Equipment Integration Hub</h2>
    <p role="status">SIMULATION ONLY — no machine connection, clinical validation or release authority.</p>
    <fieldset>
      <legend>1. Machine profile and API</legend>
      <label>Machine type / profile name<input value={name} maxLength={200} onChange={e=>{invalidate();setName(e.target.value);}} /></label>
      <label>HTTPS API endpoint<input type="url" value={endpoint} maxLength={2048} onChange={e=>{invalidate();setEndpoint(e.target.value);}} /></label>
      <label>Authentication method<select value={authentication} onChange={e=>{invalidate();setAuthentication(e.target.value as ConnectionDraft["authentication"]);}}><option value="none">None</option><option value="api-key">API key</option><option value="bearer">Bearer token</option></select></label>
      <p>Credentials are not collected in this preview. Endpoint validation checks syntax only.</p>
    </fieldset>
    <fieldset>
      <legend>2. Response schema and sample JSON</legend>
      <label>JSON Schema (supported subset)<textarea rows={12} maxLength={65536} value={schema} onChange={e=>{invalidate();setSchema(e.target.value);}} /></label>
      <label>Sample response records (JSON array)<textarea rows={12} maxLength={262144} value={records} onChange={e=>{invalidate();setRecords(e.target.value);}} /></label>
    </fieldset>
    <fieldset>
      <legend>3. Map vendor fields to Tiger</legend>
      {fields.map(field=><label key={field}>{field}<input value={mapping[field]} maxLength={256} onChange={e=>{invalidate();setMapping(m=>({...m,[field]:e.target.value}));}} /></label>)}
      <label>Source temperature unit<select value={temperatureUnit} onChange={e=>{invalidate();setTemperatureUnit(e.target.value as MachineProfile["temperatureUnit"]);}}><option>C</option><option>F</option></select></label>
      <label>Source pressure unit<select value={pressureUnit} onChange={e=>{invalidate();setPressureUnit(e.target.value as MachineProfile["pressureUnit"]);}}><option>kPa</option><option>bar</option><option>Pa</option></select></label>
    </fieldset>
    <button type="button" onClick={validate}>Validate sample and mapping</button>
    {error && <p role="alert">{error}</p>}
    {message && <p role="status">{message}</p>}
    <fieldset>
      <legend>4. Telemetry stream — simulated</legend>
      <button type="button" disabled={!validated.length||running} onClick={()=>{setCount(0);setRunning(true);setMessage("Replaying synthetic records.");}}>Start replay</button>
      <button type="button" disabled={!running} onClick={()=>{setRunning(false);setMessage("Replay paused.");}}>Stop</button>
      <p>Received {count} / {validated.length} validated samples</p>
      {latest && <p>Latest: {latest.temperatureC.toFixed(1)} °C · {latest.pressureKPa.toFixed(1)} kPa · {latest.phase}</p>}
      <table><caption>Simulated telemetry, not clinical evidence</caption><thead><tr><th>Time (UTC)</th><th>Cycle</th><th>Phase</th><th>°C</th><th>kPa</th></tr></thead><tbody>{visible.map((sample,i)=><tr key={i}><td>{sample.timestamp}</td><td>{sample.cycleReference}</td><td>{sample.phase}</td><td>{sample.temperatureC.toFixed(1)}</td><td>{sample.pressureKPa.toFixed(1)}</td></tr>)}</tbody></table>
    </fieldset>
  </section>;
}

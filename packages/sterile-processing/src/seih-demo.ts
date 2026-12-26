/** Synthetic demonstration only; not a manufacturer contract or validated cycle. */
export const demoSchema = JSON.stringify({
  type:"object", additionalProperties:false, required:["cycle","time","sensor"],
  properties:{
    cycle:{type:"object",additionalProperties:false,required:["id","phase"],properties:{id:{type:"string"},phase:{type:"string"}}},
    time:{type:"string"},
    sensor:{type:"object",additionalProperties:false,required:["temperature","pressure"],properties:{temperature:{type:"number"},pressure:{type:"number"}}}
  }
},null,2);
export const demoMapping = {cycleReference:"cycle.id",timestamp:"time",temperatureC:"sensor.temperature",pressureKPa:"sensor.pressure",phase:"cycle.phase"} as const;
export const demoRecords = JSON.stringify([
  {cycle:{id:"SIM-001",phase:"preheat"},time:"2026-01-01T10:00:00Z",sensor:{temperature:25,pressure:101}},
  {cycle:{id:"SIM-001",phase:"heating"},time:"2026-01-01T10:01:00Z",sensor:{temperature:75,pressure:140}},
  {cycle:{id:"SIM-001",phase:"exposure"},time:"2026-01-01T10:02:00Z",sensor:{temperature:134,pressure:304}},
  {cycle:{id:"SIM-001",phase:"exposure"},time:"2026-01-01T10:03:00Z",sensor:{temperature:133.8,pressure:303}},
  {cycle:{id:"SIM-001",phase:"cooling"},time:"2026-01-01T10:04:00Z",sensor:{temperature:90,pressure:125}},
  {cycle:{id:"SIM-001",phase:"finished"},time:"2026-01-01T10:05:00Z",sensor:{temperature:45,pressure:101}}
],null,2);

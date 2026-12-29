import type { DatabaseSync } from "node:sqlite"
import { dirname } from "node:path"
import { check, legacy, openRead } from "./project.ts"
import type { ReadScope } from "./recall.ts"

// Archived notebooks are read-only.
export function history<T>(fn:(db:DatabaseSync)=>T) {
  if (!check(dirname(dirname(legacy)),true) || !check(dirname(legacy),true) || !check(legacy)) return
  const db = openRead(legacy)
  try { return fn(db) } finally { db.close() }
}

export function previous(id?:string) {
  return history(db=>db.prepare(`SELECT id,question,updated,lastNote,steps AS notes,
    next AS checkpoint,reason,1 AS legacy FROM studies ${id?"WHERE id=?":""} ORDER BY updated DESC`).all(...(id?[id]:[]))) ?? []
}
const belongs = "SELECT l.note FROM sd_link l JOIN sd_observation o ON o.id=l.ref WHERE o.task=?"
function has(db:DatabaseSync,name:string) {
  return db.prepare("SELECT 1 FROM sqlite_master WHERE name=?").get(name)
}
export function index(topic:string) {
  return history(db=>{
    if (!db.prepare("SELECT 1 FROM studies WHERE id=?").get(topic)) return
    const legacyNotes = db.prepare(`SELECT id,subject,kind,status FROM sd_versions
      WHERE id IN (`+belongs+`) ORDER BY seq`).all(topic)
    const legacySources = has(db,"receipts") ?
      db.prepare("SELECT evidence AS id FROM receipts WHERE task=?").all(topic) : []
    return {legacyNotes,legacySources}
  })
}
export function original(topic:string,id:string,scope:ReadScope) {
  return history(db=>{
    const note = db.prepare("SELECT * FROM sd_versions WHERE id=?").get(id)
    if (note && scope!=="project" && !db.prepare(belongs+" AND l.note=? LIMIT 1").get(topic,id)) return
    if (!note) {
      const raw = db.prepare("SELECT id,kind,text FROM sd_observation WHERE id=? AND task=?").get(id,topic)
      if (!raw) return
      const source = has(db,"receipts") ? db.prepare("SELECT source FROM receipts WHERE evidence=? AND task=?").get(id,topic) : undefined
      const {kind,path,hash,from} = JSON.parse(String(source?.source ?? "{}"))
      return {legacy:true,...raw,source:source?{scope:kind,path,hash,first:from}:undefined}
    }
    const refs = db.prepare("SELECT ref FROM sd_link WHERE note=?").all(id).map(row=>row.ref)
    const probe = has(db,"sd_probe") && db.prepare("SELECT step,probe FROM sd_probe WHERE note=?").get(id)
    const prediction = has(db,"sd_inquiry") && db.prepare("SELECT * FROM sd_inquiry WHERE id=?").get(id)
    return {legacy:true,...note,refs,probe,prediction}
  })
}

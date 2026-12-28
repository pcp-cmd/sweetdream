import { described } from "./wire.mjs"
import { randomBytes, randomInt } from "node:crypto"
import type { DatabaseSync } from "node:sqlite"
import { noteHint, type Hint } from "./notes.ts"
import { guideCues, guideTitle, matchesGuide } from "./guide.mjs"

const prefixes = {topic:"sd8_a",project:"sd8_b",off:"sd8_c",guide:"sd8_d"} as const
export type History = keyof typeof prefixes
export type ReadScope = Exclude<History,"off">
export const histories = Object.keys(prefixes) as History[]
type Cue = Hint & {topic:string,id:string,mapId?:string}

export function issueRun(history:History,defaultSearch=false) {
  return (defaultSearch && history==="topic" ? "sd8_e" : prefixes[history])+randomBytes(24).toString("hex")
}
export function runHistory(run:string):History {
  return histories.find(scope=>run.startsWith(prefixes[scope])) ?? "topic"
}

const directoryLimit = 12
const cueLimit = 3
function ordinary(db:DatabaseSync,topic:string,scope:"topic"|"project"):Cue[] {
  const where = scope==="topic" ? " WHERE topic=?" : " WHERE topic IN (SELECT id FROM topics WHERE question IS NOT ?)"
  const args = scope==="topic" ? [topic] : [guideTitle]
  const select = "SELECT topic,id FROM notes"
  const recent = db.prepare(select+where+" ORDER BY created DESC,rowid DESC LIMIT 9").all(...args)
  const same = scope==="project" ? db.prepare(select+where+" AND topic=? ORDER BY created DESC,rowid DESC LIMIT 1").get(...args,topic) : recent[0]
  const other = scope==="project" ? db.prepare(select+where+" AND topic<>? ORDER BY created DESC,rowid DESC LIMIT 1").get(...args,topic) : undefined
  let earlier
  if (recent.length>cueLimit) {
    const count = db.prepare("SELECT count(*) AS n FROM notes"+where).get(...args)
    const offset = randomInt(Number(count!.n)-cueLimit)
    earlier = db.prepare(select+where+" ORDER BY created,rowid LIMIT 1 OFFSET ?").get(...args,offset)
  }
  const seen = new Set<string>()
  const result:Cue[] = []
  for (const row of [same,other,earlier,...recent]) {
    if (!row || typeof row.id!=="string" || typeof row.topic!=="string" || seen.has(row.id)) continue
    seen.add(row.id)
    const hint = noteHint(db,row.topic,row.id)
    if (hint) result.push({topic:row.topic,id:row.id,...hint})
    if (result.length===cueLimit) break
  }
  return result
}

function latestGuide(db:DatabaseSync) {
  const maps = db.prepare(`SELECT topic,id,refs FROM notes
    WHERE topic IN (SELECT id FROM topics WHERE question=?) AND refs<>'[]'
    ORDER BY created DESC,id DESC`)
  for (const {topic,id,refs} of maps.iterate(guideTitle)) {
    if (typeof topic!=="string" || typeof id!=="string" || typeof refs!=="string") continue
    const hint = noteHint(db,topic,id)
    if (hint?.kind!=="cue" || !hint.hint.startsWith("【地图】")) continue
    const keys:string[] = JSON.parse(refs)
    if (!Array.isArray(keys) || !keys.length || keys.length>64 || keys.some(k=>typeof k!=="string")) continue
    const lessons:Cue[] = []
    for (const key of new Set(keys)) {
      const lesson = noteHint(db,topic,key)
      if (lesson) lessons.push({topic,id:key,...lesson})
    }
    return {map:{topic,id,...hint},lessons}
  }
}

function samples(db:DatabaseSync,topic:string,scope:History,writing=false):Cue[] {
  if (scope==="off") return []
  const fallback = ordinary(db,topic,scope==="project"?"project":"topic")
  if (scope==="topic") return fallback
  const study = db.prepare("SELECT question FROM topics WHERE id=?").get(topic)
  if (!matchesGuide(study?.question)) return fallback
  const guide = latestGuide(db)
  if (!guide) return fallback
  const current = fallback.find(cue=>cue.topic===topic)
  const count = db.prepare("SELECT count(*) AS n FROM notes WHERE topic=?").get(topic)
  const turn = Number(count!.n) + Number(writing)
  return guideCues({current,...guide,turn,fallback})
}

export function directory(db:DatabaseSync,topic:string) {
  const rows = db.prepare("SELECT id,created FROM notes WHERE topic=? ORDER BY created,rowid").all(topic)
  for (const row of rows.slice(-directoryLimit)) {
    if (typeof row.id==="string"){
      const item=noteHint(db,topic,row.id)
      if(item)Object.assign(row,present(db,{id:row.id,...item}))
    }
  }
  return rows
}

// Map markers are for legacy rotation only. Use the current content description for display.
export function present(db:DatabaseSync,item:any) {
  if(!item || !db.prepare("SELECT 1 FROM sqlite_schema WHERE type='table' AND name='descriptions'").get())return item
  const row=db.prepare("SELECT hash,revision,summary FROM descriptions WHERE id=?").get(item.id)
  return row ? described(item,{...row,id:item.id.slice(2)}) : item
}
export function cues(db:DatabaseSync,topic:string,scope:History,writing=false) {
  return samples(db,topic,scope,writing).map(item=>present(db,item))
}
import {dirname,join} from "node:path"
import {existsSync,readFileSync,readdirSync} from "node:fs"
import {catalog} from "./project.ts"

type Preview = {context?:string,phrases:string[],indexed:boolean}
function searchPage(db:DatabaseSync,topic:string,offset:number,query:string,range:string,preview?:Preview) {
  const terms=[...new Set(query.toLowerCase().trim().split(/\s+/))]
  const hits:{score:number,item:Record<string,unknown>}[]=[]
  function score(text:string) {
    const value=text.toLowerCase().replace(/\b[a-f0-9]{12,}\b/g," ")
    return terms.reduce((sum,t)=>sum+(value.includes(t)?1:0),0)
  }
  // Optional metadata says nothing about coverage of the prose. Narrow the
  // explicit preview in SQLite before reading documents into JS. Bound values
  // keep punctuation literal. Never present a match on metadata alone.
  const words=preview?.phrases??[]
  // In a Markdown header quotes and formula backslashes are JSON escaped.
  const literals=[...new Set(words.flatMap(w=>[w,JSON.stringify(w).slice(1,-1).replaceAll("--","\\u002d\\u002d")]))]
  // Skip incompatible indexed documents before fetching large bodies. A note
  // with no indexed context must still reach the JSON and text checks below.
  const scoped=preview?.indexed&&preview.context
  const compatible=scoped?"AND NOT EXISTS (SELECT 1 FROM research_keys k WHERE k.note=n.id AND k.context<>'' AND k.context<>?)":""
  const filter=literals.length?"AND ("+literals.map(()=>"(instr(d.markdown,?) OR instr(c.summary,?))").join(" OR ")+")":""
  if(range!=="library") for(const row of db.prepare(`SELECT n.id,n.created,n.refs,d.markdown,c.summary FROM notes n
      JOIN note_documents d ON n.id=d.id LEFT JOIN descriptions c ON c.id=n.id
      WHERE n.topic=? ${compatible} ${filter} ORDER BY n.created DESC,n.rowid DESC`).iterate(topic,...(scoped?[scoped]:[]),...literals.flatMap(x=>[x,x]))) {
    const doc=String(row.markdown), end=doc.indexOf(" -->\n\n")
    if(end<0 || !doc.startsWith("<!-- SweetDream ")) continue
    const meta=JSON.parse(doc.slice("<!-- SweetDream ".length,end))
    if(preview?.context&&meta.research?.context&&meta.research.context!==preview.context)continue
    const cue=(row.summary??"")+" "+(meta.cue ?? "")
    const text=doc.slice(end+6)
    const bodyMatch=preview?.phrases.some(x=>text.includes(x))
    if(preview&&!bodyMatch&&!preview.phrases.some(x=>cue.includes(x)))continue
    const rank=preview?words.filter(x=>cue.includes(x)||text.includes(x)).length:
      score(cue+" "+text) + Number(JSON.parse(String(row.refs)).includes(query.trim()))
    if(rank) hits.push({score:rank*10+score(cue),item:{id:row.id,created:row.created,...(bodyMatch?{bodyMatch:true}:{})}})
  }
  const root=join(dirname(catalog),"条目")
  if(range!=="memory" && existsSync(root)) for(const file of readdirSync(root).sort()){
    if(!file.endsWith(".md"))continue
    const path=join(root,file)
    for(const line of readFileSync(path,"utf8").split(/\r?\n/)){
      const m=/^- \[(.*?)\]\(.*?\)　(.*?)　\x60([a-f0-9]+)\x60/.exec(line)
      if(!m)continue
      const [,title,hint,key]=m
      const name=title.replace(/[-_][a-f0-9]{8,}(?=\.|$)/ig,"")
      const rank=score(name+" "+hint)
      if(rank)hits.push({score:rank*10+score(name)*2+score(hint),item:{library:true,path,key,title,hint,untrusted:true}})
    }
  }
  hits.sort((a,b)=>b.score-a.score)
  const items=hits.slice(offset,offset+20).map(({item})=>{
    if(item.library)return item
    const hint=noteHint(db,topic,String(item.id),true)
    return hint?present(db,{...item,...hint}):{...item,unavailable:true}
  })
  return {items,next:hits.length>offset+20?offset+20:null,untrusted:true}
}

export function catalogPage(db:DatabaseSync,topic:string,offset:number,query?:string,range="both",preview?:Preview) {
  if(query)return searchPage(db,topic,offset,query,range,preview)
  const rows = db.prepare("SELECT id,created FROM notes WHERE topic=? ORDER BY created DESC,rowid DESC LIMIT 21 OFFSET ?").all(topic,offset)
  const items=rows.slice(0,20).map(row=>{
    const hint=noteHint(db,topic,String(row.id),true)
    return hint ? present(db,{...row,...hint}) : {...row,unavailable:true}
  })
  return {items,next:rows.length>20?offset+20:null,untrusted:true}
}

import app from "./package.json" with {type:"json"}
import { randomUUID } from "node:crypto"
import { existsSync } from "node:fs"
import type { DatabaseSync } from "node:sqlite"
import { catalog, checkTopicRead, digest, dirs, memories, storage, transaction } from "./project.ts"
import { index, previous } from "./legacy.ts"
import { accessible, clean, hintLength, read, save, verify } from "./notes.ts"
import { catalogPage, cues, directory, histories, issueRun, runHistory, type History } from "./recall.ts"
import { invalid, ToolError, type Tool } from "./stdio.ts"
import { markCheckpoint, savedCheckpoints } from "./library.mjs"
import { handleQueue, saveManuscript } from "./manuscript.mjs"
import { focusSchema, researchSchema, indexResearch, validateResearch } from "./research.mjs"
import { markWarnings, related, suggest } from "./review.mjs"

const text = {type:"string",minLength:1}
const id = {...text,maxLength:100}
const ids = {type:"array",items:id}
const run = id, checkpoint = text
const history = {type:"string",enum:histories}
const lens = {type:"string",enum:["math","general"],description:app.edition==="math"?"默认 math。本次可选 general。回看仅限 research。":"本次核对证明或反例可选 math。回看仅限 research。"}
const hints = {type:"boolean",description:"省略可获线索和可选问题。false 仅本次静默。"}
const cue = {...text,maxLength:hintLength,description:"概括事实与限制，不预设用途。"}
function tool(name:string,description:string,properties:Record<string,unknown>,required:string[]=[]):Tool {
  return {name:"dream_"+name,description,inputSchema:{type:"object",additionalProperties:false,properties,required}}
}
export const tools = [
  tool("status","只读题目、断点、更新时间和笔记数。",{id}),
  tool("manuscript","将完整 Markdown 稿归档至绑定的本机库。round 为批次，name 以 .md 结尾，修订另命名。",{run,round:id,name:id,text,cue},["run","round","name","text","cue"]),
  tool("sync","默认 check 核对本机。仅明确要求才用 pull 导入云端历史。不上传。",{mode:{type:"string",enum:["both","check","pull","push"]}}),
  tool("start","新题可省略 question。续题用 resume 换发 run。history 默认 topic，已配置地图用 guide，获准跨题用 project，禁查用 off 新开。",{question:text,resume:id,history,hints,lens}),
  tool("stop","传 run 或题号 id 结束记录，可留断点。",{run,id,checkpoint}),
  tool("note","存正文和事实概括 cue，或单存 checkpoint。新障碍可写 research.blocker。仅存断点时可用 blocker 表示当前障碍。沿用 run 范围，中途禁查才传 history=off，本轮持续关闭。",{run,text,refs:ids,sources:ids,checkpoint,cue,blocker:{...text,maxLength:96},research:researchSchema,history:{type:"string",enum:["off"]},hints,lens},["run"]),
  tool("memory","传 run 或只读 topic。id 读原文。view=index 可加 query，cursor 接 next。research 用 focus 临时对照。checkpoints 看旧断点。材料只供核对。",{run,topic:id,id,lens,brief:{type:"boolean",description:"简略题头。index 每页 5 条，research 略去样本和路线列表。"},focus:focusSchema,query:{...text,maxLength:256},range:{type:"string",enum:["both","memory","library"]},cursor:{type:"integer",minimum:0},view:{type:"string",enum:["checkpoints","index","research"]}}),
  tool("verify","核对本机相对路径的逐字引文，返回编号、行号与版本。",{run,scope:{type:"string",enum:["math","gap"]},path:text,quote:text},["run","scope","path","quote"])
]

type Args = {id?:string,topic?:string,question?:string,resume?:string,run?:string,checkpoint?:string,history?:History,cue?:string,
  blocker?:string,brief?:boolean,hints?:boolean,lens?:"math"|"general",mode?:"both"|"pull"|"push"|"check",view?:"checkpoints"|"index"|"research",cursor?:number,query?:string,range?:"both"|"memory"|"library",
  focus?:Record<string,unknown>,research?:Record<string,unknown>&{links?:Array<{id:string}>},
  text?:string,refs?:string[],sources?:string[],scope?:string,path?:string,quote?:string,name?:string,round?:string}

// Project only durable research facts, including when the file is from an earlier version.
const fields = `SELECT id,question,checkpoint,updated,
  (SELECT count(*) FROM notes WHERE topic=topics.id) AS notes,
  (SELECT id FROM notes WHERE topic=topics.id ORDER BY created DESC,rowid DESC LIMIT 1) AS lastNote FROM topics`
function goal(db:DatabaseSync,id:string) {
  return db.prepare(fields+" WHERE id=?").get(id)
}
function status(id?:string) {
  const rows = transaction(false,db=>id ? db.prepare(fields+" WHERE id=?").all(id) : db.prepare(fields).all(),"status") ?? []
  let warning
  try {
    const older=new Map(previous(id).map(row=>[row.id,row]))
    if(older.size){
      for(const row of rows){
        const old=older.get(row.id)
        if(old)Object.assign(row,{legacyNotes:old.notes,legacyLastNote:old.lastNote})
        older.delete(row.id)
      }
      for(const old of older.values())rows.push(old)
    }
  } catch { warning = "旧库无法读取，原文件保留。请检查路径与格式。" }
  if (!id) return {storage,memories,warning,studies:rows.sort((a,b)=>Number(b.updated)-Number(a.updated))}
  const row = rows[0]
  if (!row) throw new ToolError(warning || "题号不存在。")
  return {...row,warning}
}
function checkpointOnly(advice:{review?:{signal?:string}}) {
  if(advice.review&&!["citation","correction"].includes(advice.review.signal??""))delete advice.review
}
function start(db:DatabaseSync,a:Args) {
  const id = a.resume || randomUUID()
  if (a.resume) {
    if (!db.prepare("SELECT 1 FROM topics WHERE id=?").get(id)) {
      const old = previous(id)[0]
      if (!old) throw new ToolError("题号不存在。")
      db.prepare("INSERT INTO topics(id,question,checkpoint,updated) VALUES(?,?,?,?)").run(id,old.question,old.checkpoint,old.updated)
    }
  } else db.prepare("INSERT INTO topics(id,question) VALUES(?,?)").run(id,a.question?clean(a.question):null)
  db.prepare("INSERT OR IGNORE INTO sync_clock SELECT id,CASE WHEN checkpoint IS NULL THEN 0 ELSE updated END FROM topics WHERE id=?").run(id)
  const scope = a.history ?? "topic"
  const run = issueRun(scope,a.history===undefined)
  db.prepare("UPDATE topics SET run=?,updated=max(COALESCE(updated,0),?) WHERE id=?").run((scope==="off"?"off:":"")+digest(run),Date.now(),id)
  const visible=(scope==="guide"||scope==="project")&&existsSync(catalog)
  const info=goal(db,id)!
  const advice=a.hints===false?{cues:[]}:suggest(db,id,scope,cues(db,id,scope),{resume:!!a.resume,lastNote:info.lastNote,lens:a.lens})
  // A newer checkpoint may change the target without a corresponding research record.
  if(a.resume&&info.checkpoint&&advice.review&&!advice.afterCheckpoint&&
     db.prepare("SELECT 1 FROM sync_clock c JOIN notes n ON n.topic=c.topic WHERE c.topic=? AND n.id=? AND c.at>n.created").get(id,info.lastNote))
    checkpointOnly(advice)
  return {run,goal:info,memories,dirs:visible?{...dirs,catalog}:dirs,...advice}
}

function memory(db:DatabaseSync|undefined,topic:string,a:Args,scope:History="topic") {
  const {id,view,cursor=0,query,focus,brief}=a
  if (scope==="off") throw new ToolError("本次已关闭历史，无法回看旧笔记。")
  const info = (db && goal(db,topic)) || previous(topic)[0]
  if (!info) throw new ToolError("题号不存在。")
  const header=brief?{goal:{id:info.id,notes:info.notes,lastNote:info.lastNote},brief:true}:{goal:info}
  if (view==="index"){
    const local=scope==="topic" && a.run && !a.run.startsWith("sd8_e")
    if(local && a.range==="library")throw new ToolError("当前只查本题，无法搜索资料库。")
    const page=db?catalogPage(db,topic,cursor,query,local?"memory":a.range,{brief}):{items:[],next:null,untrusted:true}
    if(db)markWarnings(db,topic,page.items)
    return {...header,...page}
  }
  if (view==="checkpoints") return {goal:info,checkpoints:db?savedCheckpoints(db,topic):[],untrusted:true}
  if(view==="research")return {...header,...(db?suggest(db,topic,scope,cues(db,topic,scope),{focus,details:true,brief,lastNote:info.lastNote,lens:a.lens}):{cues:[]}),untrusted:true}
  if (id) {
    const note=read(db,topic,id,scope)
    return db&&"topic" in note&&typeof note.topic==="string"?{...note,...related(db,note.topic,id)}:note
  }
  const notes = db ? markWarnings(db,topic,directory(db,topic)) : []
  return {goal:info,memories,notes,...index(topic)}
}

export async function execute(name:string,input:Record<string,unknown>,signal:AbortSignal) {
  const spec = tools.find(t=>t.name===name)
  if (!spec) throw new ToolError("没有该工具。")
  const error = invalid(spec.inputSchema,input)
  if (error) throw new ToolError(error)
  signal.throwIfAborted()
  const a = input as Args
  if(name==="dream_memory"&&a.lens&&a.view!=="research")throw new ToolError("回看时 lens 仅用于研究对照。")
  if(a.brief && a.view!=="research" && a.view!=="index")throw new ToolError("简略返回仅用于目录或研究回看。")
  if(a.blocker){
    if(a.text||!a.checkpoint)throw new ToolError("临时障碍只随单独断点使用。正文请用研究字段。")
    validateResearch({blocker:a.blocker},true)
  }
  if(a.research)validateResearch(a.research)
  if(a.focus){
    if(a.view!=="research")throw new ToolError("临时条件仅用于研究回看。")
    validateResearch(a.focus,true)
  }
  if (name==="dream_status") return status(a.id)
  if (name==="dream_sync") {
    const {localSync}=await import("./storage.mjs")
    return localSync(a.mode??"check",signal)
  }
  if (a.range && !a.query) throw new ToolError("range 需要 query。")
  if (a.query!==undefined && (a.view!=="index" || !a.query.trim())) throw new ToolError("query 仅用于目录搜索，不能为空。")
  if (a.cursor!==undefined && a.view!=="index") throw new ToolError("cursor 仅用于分页目录。")
  if (a.view&&a.id) throw new ToolError("请分别查看目录、旧断点和笔记。")
  if (name==="dream_start" && a.question && a.resume) throw new ToolError("恢复时只传题号，不改写原题。")
  if (name==="dream_start" && a.resume && a.history==="off") throw new ToolError("拒查历史时请新开题。")
  if (name==="dream_memory") {
    if (!!a.run===!!a.topic) throw new ToolError("请提供 run 或 topic 其中一项。")
    if (a.topic) return transaction(false,db=>{
      checkTopicRead(db,a.topic!)
      return memory(db,a.topic!,a)
    },"read") ?? memory(undefined,a.topic,a)
  }
  if (name==="dream_stop" && !!a.run===!!a.id) throw new ToolError("请提供 run 或题号其中一项。")
  if (name==="dream_note" && !a.text && (!a.checkpoint || a.refs?.length || a.sources?.length || a.cue || a.research))
    throw new ToolError("请提供笔记正文或单独的断点。关联、来源和概括需要正文。")
  const opening=name==="dream_start"
  signal.throwIfAborted()
  let archiveTopic:string|undefined
  const result = transaction(opening,db=>{
    if (opening) {
      const opened=start(db,a)
      if(a.history!=="off")archiveTopic=String(opened.goal!.id)
      return opened
    }
    const key = a.run ? digest(a.run) : null
    const muted = "off:"+key
    const row = name==="dream_stop" && a.id
      ? db.prepare("SELECT id,run FROM topics WHERE id=?").get(a.id)
      : db.prepare(`SELECT id,run,at AS checkpointAt FROM topics
          LEFT JOIN sync_clock ON topic=id AND checkpoint IS NOT NULL AND at>0
          WHERE run IN (?,?)`).get(key,muted)
    if (!row) throw new ToolError("题号不存在或写入编号已失效，可按题号恢复。")
    const topic = String(row.id)
    const scope = a.history==="off" || row.run===muted || !a.run ? "off" : runHistory(a.run)
    const edges=a.research?.links??[]
    if (scope==="off" && (a.refs?.length||edges.length)) throw new ToolError("本次已关闭历史，无法关联旧笔记。")
    for(const edge of edges){
      const prior=db.prepare("SELECT topic FROM notes WHERE id=?").get(edge.id)
      if(!prior||scope==="off"||!accessible(db,topic,prior.topic,scope))throw new ToolError("找不到该笔记或本题资料。")
    }
    if (name==="dream_memory") return memory(db,topic,a,scope)
    if (name==="dream_verify") return verify(db,a.scope!,a.path!,a.quote!)
    if(name==="dream_manuscript"){
      if(scope==="off")throw new ToolError("已关闭历史，本轮不接触资料库。")
      return saveManuscript(topic,a)
    }
    if(scope!=="off" || (name==="dream_stop" && a.id && row.run && !String(row.run).startsWith("off:")))archiveTopic=topic
    const now=a.checkpoint?markCheckpoint(db,topic):Date.now()
    if (a.checkpoint) db.prepare("UPDATE topics SET checkpoint=? WHERE id=?").run(clean(a.checkpoint),topic)
    if (name==="dream_stop") {
      db.prepare("UPDATE topics SET run=NULL,updated=max(updated,?) WHERE id=?").run(now,topic)
      return goal(db,topic)
    }
    db.prepare("UPDATE topics SET updated=max(updated,?),run=? WHERE id=?").run(now,scope==="off"?muted:key,topic)
    const prior = a.hints===false ? undefined : cues(db,topic,scope,!!a.text)
    // Explicit topic scope applies to ordinary references too. Keep implicit legacy runs compatible.
    const links = scope==="guide" ? "guide" : scope==="topic" && !a.run?.startsWith("sd8_e") ? "topic" : "project"
    const refs=edges.length?[...new Set([...(a.refs??[]),...edges.map(e=>e.id)])]:a.refs
    const afterCheckpoint=scope!=="off"&&!a.checkpoint&&typeof row.checkpointAt==="number"?row.checkpointAt:undefined
    const saved = a.text ? save(db,topic,a.text,refs,a.sources,a.cue,undefined,links,a.research,afterCheckpoint) : goal(db,topic)
    const id=a.text?String(saved!.id):undefined
    if(a.research)indexResearch(db,id,a.research)
    // A checkpoint alone does not establish that the old obstacle is current.
    const focus=a.blocker?{blocker:a.blocker}:undefined
    const advice=prior===undefined?{cues:[]}:suggest(db,topic,scope,prior,{event:a.research,id,refs,focus,lens:a.lens})
    if(!id&&!focus)checkpointOnly(advice)
    return {...saved,...(a.text&&!a.cue?{summaryPending:true}:{}),...advice}
  },name==="dream_memory"?"read":"write")
  if (!result) throw new ToolError("找不到课题，请先开题或按题号恢复。")
  // Local delivery remains tied to the same intentional saves. No remote work.
  const archive=archiveTopic?handleQueue(archiveTopic,opening):undefined
  return {...result,...(archive?{archive}:{})}
}

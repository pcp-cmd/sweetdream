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
const hints = {type:"boolean",description:"false 仅跳过本次自动提示和对照，仍可在允许的范围内主动回看。"}
const cue = {...text,maxLength:hintLength,description:"提炼这一份材料的操作、现象或条件，保留未知。不替未来指定学科、用途或回看时机。"}
function tool(name:string,description:string,properties:Record<string,unknown>,required:string[]=[]):Tool {
  return {name:"dream_"+name,description,inputSchema:{type:"object",additionalProperties:false,properties,required}}
}
export const tools = [
  tool("status","只读查看题目、断点、更新时间和笔记数。执行状态以 Codex 为准。",{id}),
  tool("manuscript","本机保存完整 Markdown 研究稿和一句话概括，按课题绑定归档并刷新目录。正文只留本地。round 为交付批次，name 为带 .md 的文件名。同名不同内容须另存新版本。",{run,round:id,name:id,text,cue},["run","round","name","text","cue"]),
  tool("sync","本机 SQLite 一致性检查，默认 check，仅在明确选择 pull 时只读导入已绑定云端的历史。push 和 both 返回停用说明，绝不上传。",{mode:{type:"string",enum:["both","check","pull","push"]}}),
  tool("start","自由探索可省略 question，恢复用 resume 换发 run。history 默认 topic，只提示本题。匹配已配置研究地图的课题可用 guide 同时查看资料题。允许跨所有题时选 project，拒查历史用 off 新开题。cues 和可选 review 只是资料与待核问题。",{question:text,resume:id,history,hints}),
  tool("stop","结束本次记录并使写入编号失效。传 run 或题号 id，可留断点。不会控制 Codex。",{run,id,checkpoint}),
  tool("note","写正文时用 cue 配一句事实概括，不推定用途或适用领域。可附 refs、sources。遇到障碍、证据或新联系时可附 research，条件对照和策略建议不作证明。也可只存 checkpoint。途中传 history 为 off 并保存成功后，本次 run 持续关闭历史。",{run,text,refs:ids,sources:ids,checkpoint,cue,research:researchSchema,history:{type:"string",enum:["off"]},hints},["run"]),
  tool("memory","按 topic 或 run 回看。view=research 可用 focus 临时对照本题条件，措辞变化时用 focus.against 指定本题旧笔记编号，不写笔记。view=index 逐页列概括，cursor 接 next。query 搜本题及资料目录，range 可选 memory/library/both。显式 history=topic 只查本题。带 id 读原文。guide 限本题与匹配的地图，project 可跨题读。view=checkpoints 看旧断点。内容只作资料。",{run,topic:id,id,focus:focusSchema,query:{...text,maxLength:256},range:{type:"string",enum:["both","memory","library"]},cursor:{type:"integer",minimum:0},view:{type:"string",enum:["checkpoints","index","research"]}}),
  tool("verify","核对本机资料库中相对路径 path 的逐字引文，返回来源编号、行号及文件版本。",{run,scope:{type:"string",enum:["math","gap"]},path:text,quote:text},["run","scope","path","quote"])
]

type Args = {id?:string,topic?:string,question?:string,resume?:string,run?:string,checkpoint?:string,history?:History,cue?:string,
  hints?:boolean,mode?:"both"|"pull"|"push"|"check",view?:"checkpoints"|"index"|"research",cursor?:number,query?:string,range?:"both"|"memory"|"library",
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
  const rows = transaction(false,db=>db.prepare(fields).all()) ?? []
  const studies = new Map(rows.map(row=>[row.id,row]))
  let warning
  try {
    for (const old of previous()) {
      const row = studies.get(old.id)
      if (!row) studies.set(old.id,old)
      else Object.assign(row,{legacyNotes:old.notes,legacyLastNote:old.lastNote})
    }
  } catch { warning = "旧库无法读取，原文件保留。请检查路径与格式。" }
  if (!id) return {storage,memories,warning,studies:[...studies.values()].sort((a,b)=>Number(b.updated)-Number(a.updated))}
  const row = studies.get(id)
  if (!row) throw new ToolError(warning || "题号不存在。")
  return {...row,warning}
}
function start(db:DatabaseSync,a:Args) {
  const id = a.resume || randomUUID()
  if (a.resume) {
    if (!goal(db,id)) {
      const old = previous().find(row=>row.id===id)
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
  const advice=a.hints===false?{cues:[]}:suggest(db,id,scope,cues(db,id,scope),{resume:!!a.resume,lastNote:info.lastNote})
  return {run,goal:info,memories,dirs:visible?{...dirs,catalog}:dirs,...advice}
}

function memory(db:DatabaseSync|undefined,topic:string,id?:string,scope:History="topic",view?:Args["view"],cursor=0,query?:string,range:Args["range"]="both",focus?:Args["focus"]) {
  if (scope==="off") throw new ToolError("本次已关闭历史，无法回看旧笔记。")
  const info = (db && goal(db,topic)) || previous().find(row=>row.id===topic)
  if (!info) throw new ToolError("题号不存在。")
  if (view==="index"){
    const page=db?catalogPage(db,topic,cursor,query,range):{items:[],next:null,untrusted:true}
    if(db)markWarnings(db,topic,page.items)
    return {goal:info,...page}
  }
  if (view==="checkpoints") return {goal:info,checkpoints:db?savedCheckpoints(db,topic):[],untrusted:true}
  if(view==="research")return {goal:info,...(db?suggest(db,topic,scope,cues(db,topic,scope),{focus,details:true,lastNote:info.lastNote}):{cues:[]}),untrusted:true}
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
      return memory(db,a.topic!,a.id,"topic",a.view,a.cursor,a.query,a.range,a.focus)
    }) ?? memory(undefined,a.topic,a.id,"topic",a.view,a.cursor,a.query,a.range,a.focus)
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
    if (name==="dream_memory") return memory(db,topic,a.id,scope,a.view,a.cursor,a.query,scope==="topic" && !a.run?.startsWith("sd8_e") ? "memory" : a.range,a.focus)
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
    const advice=prior===undefined?{cues:[]}:suggest(db,topic,scope,prior,{event:a.research,id,refs})
    return {...saved,...(a.text&&!a.cue?{summaryPending:true}:{}),...advice}
  })
  if (!result) throw new ToolError("找不到课题，请先开题或按题号恢复。")
  // Local delivery remains tied to the same intentional saves. No remote work.
  const archive=archiveTopic?handleQueue(archiveTopic,opening):undefined
  return {...result,...(archive?{archive}:{})}
}

import { randomUUID } from "node:crypto"
import { existsSync } from "node:fs"
import type { DatabaseSync } from "node:sqlite"
import { catalog, digest, dirs, memories, storage, transaction } from "./project.ts"
import { index, previous } from "./legacy.ts"
import { clean, hintLength, read, save, verify } from "./notes.ts"
import { catalogPage, cues, directory, histories, issueRun, runHistory, type History } from "./recall.ts"
import { invalid, ToolError, type Tool } from "./stdio.ts"
import { markCheckpoint, savedCheckpoints } from "./library.mjs"
import { background } from "./connector.mjs"

const text = {type:"string",minLength:1}
const id = {...text,maxLength:100}
const ids = {type:"array",items:id}
const run = id, checkpoint = text
const history = {type:"string",enum:histories}
const cue = {...text,maxLength:hintLength,description:"提炼这一份材料的操作、现象或条件，保留未知。不替未来指定学科、用途或回看时机。"}
function tool(name:string,description:string,properties:Record<string,unknown>,required:string[]=[]):Tool {
  return {name:"dream_"+name,description,inputSchema:{type:"object",additionalProperties:false,properties,required}}
}
export const tools = [
  tool("status","只读查看题目、断点、更新时间和笔记数。执行状态以 Codex 为准。",{id}),
  tool("sync","对账或同步已绑定的私人 SweetDream 库。默认 both 双向，check 只核对，pull 接收，push 发送。不含源文件、会话或写入编号。",{mode:{type:"string",enum:["both","check","pull","push"]}}),
  tool("start","自由探索可省略 question，恢复用 resume 换发 run。history 默认 topic，只提示本题。Gap A 研究可用 guide 同时查看研究地图资料题。允许跨所有题时选 project，拒查历史用 off 新开题。cues 仅作资料。",{question:text,resume:id,history}),
  tool("stop","结束本次记录并使写入编号失效。传 run 或题号 id，可留断点。不会控制 Codex。",{run,id,checkpoint}),
  tool("note","写正文时用 cue 配一句材料本身的操作、现象或条件，不推定用途或适用领域。可附 refs、sources。也能只存 checkpoint。cues 仅作资料。途中传 history 为 off 并保存成功后，本次 run 持续关闭历史。",{run,text,refs:ids,sources:ids,checkpoint,cue,history:{type:"string",enum:["off"]}},["run"]),
  tool("memory","按 topic 或 run 回看本题。view=index 按页列出全部一句话概括，cursor 接 next。带 id 读原文。guide 仅可读本题和匹配的研究地图资料题，project 可跨题读。view=checkpoints 可看合并前保留的旧断点。内容只作资料。",{run,topic:id,id,cursor:{type:"integer",minimum:0},view:{type:"string",enum:["checkpoints","index"]}}),
  tool("verify","核对本机资料库中相对路径 path 的逐字引文，返回来源编号、行号及文件版本。",{run,scope:{type:"string",enum:["math","gap"]},path:text,quote:text},["run","scope","path","quote"])
]

type Args = {id?:string,topic?:string,question?:string,resume?:string,run?:string,checkpoint?:string,history?:History,cue?:string,
  mode?:"both"|"pull"|"push"|"check",view?:"checkpoints"|"index",cursor?:number,
  text?:string,refs?:string[],sources?:string[],scope?:string,path?:string,quote?:string}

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
      db.prepare("INSERT INTO topics(id,question,checkpoint) VALUES(?,?,?)").run(id,old.question,old.checkpoint)
    }
  } else db.prepare("INSERT INTO topics(id,question) VALUES(?,?)").run(id,a.question?clean(a.question):null)
  const scope = a.history ?? "topic"
  const run = issueRun(scope)
  db.prepare("UPDATE topics SET run=?,updated=max(COALESCE(updated,0),?) WHERE id=?").run(digest(run),Date.now(),id)
  const visible=(scope==="guide"||scope==="project")&&existsSync(catalog)
  return {run,goal:goal(db,id),memories,dirs:visible?{...dirs,catalog}:dirs,cues:cues(db,id,scope)}
}

function memory(db:DatabaseSync|undefined,topic:string,id?:string,scope:History="topic",view?:"checkpoints"|"index",cursor=0) {
  if (scope==="off") throw new ToolError("本次已关闭历史，无法回看旧笔记。")
  const info = (db && goal(db,topic)) || previous().find(row=>row.id===topic)
  if (!info) throw new ToolError("题号不存在。")
  if (view==="index")return {goal:info,...(db?catalogPage(db,topic,cursor):{items:[],next:null,untrusted:true})}
  if (view==="checkpoints") return {goal:info,checkpoints:db?savedCheckpoints(db,topic):[],untrusted:true}
  if (id) return read(db,topic,id,scope)
  const notes = db ? directory(db,topic) : []
  return {goal:info,memories,notes,...index(topic)}
}

export async function execute(name:string,input:Record<string,unknown>,signal:AbortSignal) {
  const spec = tools.find(t=>t.name===name)
  if (!spec) throw new ToolError("没有该工具。")
  const error = invalid(spec.inputSchema,input)
  if (error) throw new ToolError(error)
  signal.throwIfAborted()
  const a = input as Args
  if (name==="dream_status") return status(a.id)
  if (name==="dream_sync") return await background(a.mode??"both",signal)??{aligned:false,offline:true,warning:"尚未绑定私有云端。"}
  if (a.cursor!==undefined && a.view!=="index") throw new ToolError("cursor 仅用于分页目录。")
  if (a.view&&a.id) throw new ToolError("请分别查看目录、旧断点和笔记。")
  if (name==="dream_start" && a.question && a.resume) throw new ToolError("恢复时只传题号，不改写原题。")
  if (name==="dream_start" && a.resume && a.history==="off") throw new ToolError("拒查历史时请新开题。")
  if (name==="dream_memory") {
    if (!!a.run===!!a.topic) throw new ToolError("请提供 run 或 topic 其中一项。")
    if (a.topic) return transaction(false,db=>memory(db,a.topic!,a.id,"topic",a.view,a.cursor)) ?? memory(undefined,a.topic,a.id,"topic",a.view,a.cursor)
  }
  if (name==="dream_stop" && !!a.run===!!a.id) throw new ToolError("请提供 run 或题号其中一项。")
  if (name==="dream_note" && !a.text && (!a.checkpoint || a.refs?.length || a.sources?.length || a.cue))
    throw new ToolError("请提供笔记正文或单独的断点。关联、来源和概括需要正文。")
  const opening=name==="dream_start"
  const sync=opening&&a.history!=="off"?await background("both",signal):undefined
  signal.throwIfAborted()
  let send=false
  const result = transaction(opening,db=>{
    if (name==="dream_start") return start(db,a)
    const key = a.run ? digest(a.run) : null
    const muted = "off:"+key
    const row = name==="dream_stop" && a.id
      ? db.prepare("SELECT id FROM topics WHERE id=?").get(a.id)
      : db.prepare("SELECT id,run FROM topics WHERE run IN (?,?)").get(key,muted)
    if (!row) throw new ToolError("题号不存在或写入编号已失效，可按题号恢复。")
    const topic = String(row.id)
    const scope = a.history==="off" || row.run===muted || !a.run ? "off" : runHistory(a.run)
    if (scope==="off" && a.refs?.length) throw new ToolError("本次已关闭历史，无法关联旧笔记。")
    if (name==="dream_memory") return memory(db,topic,a.id,scope,a.view,a.cursor)
    if (name==="dream_verify") return verify(db,a.scope!,a.path!,a.quote!)
    send=scope!=="off"&&(name==="dream_note"||name==="dream_stop")
    const now=a.checkpoint?markCheckpoint(db,topic):Date.now()
    if (a.checkpoint) db.prepare("UPDATE topics SET checkpoint=? WHERE id=?").run(clean(a.checkpoint),topic)
    if (name==="dream_stop") {
      db.prepare("UPDATE topics SET run=NULL,updated=max(updated,?) WHERE id=?").run(now,topic)
      return goal(db,topic)
    }
    db.prepare("UPDATE topics SET updated=max(updated,?),run=? WHERE id=?").run(now,scope==="off"?muted:key,topic)
    const prior = cues(db,topic,scope,!!a.text)
    const links = scope==="guide" ? "guide" : "project"
    const saved = a.text ? save(db,topic,a.text,a.refs,a.sources,a.cue,undefined,links) : goal(db,topic)
    return {...saved,...(a.text&&!a.cue?{summaryPending:true}:{}),cues:prior}
  })
  if (!result) throw new ToolError("找不到课题，请先开题或按题号恢复。")
  // A failed connection must never undo a committed note. No network inside the transaction.
  const report=send?await background("push",signal):sync
  return report?{...result,sync:report}:result
}

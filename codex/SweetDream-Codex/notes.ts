import { readFileSync } from "node:fs"
import { isAbsolute, join } from "node:path"
import { randomUUID } from "node:crypto"
import type { DatabaseSync } from "node:sqlite"
import { check, digest, dirs, gapLocations, filename, storedDocument, topicDocuments, verifiedDocument } from "./project.ts"
import { uuid, excerpt, singleLine as validLine, unsafeText } from "./wire.mjs"
export { filename } from "./project.ts"
import { original } from "./legacy.ts"
import { guideTitle, matchesGuide } from "./guide.mjs"
import type { ReadScope } from "./recall.ts"
import { ToolError } from "./stdio.ts"

export function clean(text:string) {
  if (!text.trim()) throw new ToolError("文本不能为空。")
  if (unsafeText(text))
    throw new ToolError("请先去除凭据或隐藏控制字符。")
  return text
}

function document(scope:string,path:string) {
  const parts = path.split(/[\\/]/)
  if ((scope!=="math" && scope!=="gap") || !isAbsolute(dirs[scope]) ||
      !/\.md$/i.test(path) || parts.some(p=>!p || /[:\0]|[. ]$/.test(p)))
    throw new ToolError("请使用资料库内的 Markdown 相对路径。")
  const locations = scope==="gap" ? gapLocations : [[dirs.math]]
  candidate: for (const [root,...prefix] of locations) {
    let file = root
    for (const part of [...prefix,...parts]) {
      if (!check(file,true)) continue candidate
      file = join(file,part)
    }
    if (check(file)) return readFileSync(file)
  }
  throw new ToolError("资料不存在。")
}
function countLines(text:string,end:number) {
  let lines=0
  for(let i=0;i<end;i++)if(text.charCodeAt(i)===10)lines++
  return lines
}
export function verify(db:DatabaseSync,scope:string,path:string,quote:string) {
  const bytes = document(scope,clean(path))
  let text:string
  try {text=new TextDecoder("utf-8",{fatal:true,ignoreBOM:true}).decode(bytes).replace(/\r\n?/g,"\n")}
  catch {throw new ToolError("来源不是有效的 UTF-8 文本。")}
  const needle = clean(quote).replace(/\r\n?/g,"\n")
  const at = text.indexOf(needle)
  if (at<0) throw new ToolError("未找到逐字引文。")
  const first = 1+countLines(text,at)
  const last = first+countLines(needle,needle.length-1)
  const hash = digest(bytes)
  const id = "s-"+digest(JSON.stringify([scope,path,hash,first,last,needle]))
  const source={id,scope,path,hash,first,last}
  const saved=db.prepare("INSERT OR IGNORE INTO sources VALUES(?,?,?,?,?,?)").run(id,scope,path,hash,first,last)
  if(!saved.changes && JSON.stringify(references(db,[id])[0])!==JSON.stringify(source))
    throw new ToolError("该编号的来源记录与原文不符。")
  return {...source,repeated:text.indexOf(needle,at+1)>=0}
}
// A single ordered join preserves repeated references and the caller's order.
function references(db:DatabaseSync,ids:string[]) {
  if(!ids.length)return []
  const rows=db.prepare(`SELECT s.* FROM json_each(?) k JOIN sources s ON s.id=k.value
    ORDER BY k.key`).all(JSON.stringify(ids))
  if(rows.length!==ids.length)throw new ToolError("没有该来源编号。")
  return rows
}
// One snapshot per path within this read. Compare each quote with its own
// original hash. Never reuse a digest between separate tool calls.
function version(row:Record<string,unknown>,files=new Map<string,string>()) {
  const key=String(row.scope)+"\0"+row.path
  if(!files.has(key)){
    try { files.set(key,digest(document(String(row.scope),String(row.path)))) }
    catch { files.set(key,"") }
  }
  const hash=files.get(key)
  return !hash?"unavailable":hash===row.hash?"unchanged":"changed"
}
export const hintLength = 96
export type Hint = {hint:string,kind:"cue"|"excerpt",untrusted:true}
function singleLine(value:unknown) {
  if (typeof value!=="string" || !validLine(value))
    throw new ToolError("概括只能写一行，最多 96 个字符。")
  return clean(value)
}
const header = "<!-- SweetDream ", separator = " -->\n\n"
// Canonical local format. All readers check the embedded identity, including
// the native stream, which must not query unrelated metadata.
export function unpack(raw:string,id:string,topic:string) {
  const end=raw.indexOf(separator)
  const meta=raw.startsWith(header)&&end>header.length?JSON.parse(raw.slice(header.length,end)):null
  if(meta?.id!==id||meta.topic!==topic)throw new ToolError("笔记编号或课题与正文不符。")
  return {meta,body:raw.slice(end+separator.length)}
}
export function documentRow(db:DatabaseSync,row:Record<string,any>) {
  const raw="markdown" in row ? verifiedDocument(row.markdown,row.hash) : storedDocument(db,row.id,row.hash)
  const {meta,body}=unpack(raw,row.id,row.topic)
  const keys=Array.isArray(meta.sources) && meta.sources.map((s:any)=>s?.id)
  if(!keys || JSON.stringify(keys)!==row.sources || new Date(row.created).toISOString()!==meta.created ||
     !Array.isArray(meta.refs) || JSON.stringify(meta.refs)!==row.refs)
    throw new ToolError("笔记的时间或关联记录与正文不符。")
  const sources=references(db,keys)
  if(JSON.stringify(sources)!==JSON.stringify(meta.sources))throw new ToolError("来源与笔记原文不一致。")
  return {meta,body,sources}
}
export function* topicLines(args:string[]) {
  const [topic]=args
  if(args.length!==1 || !uuid.test(topic))throw new ToolError("请在 --notes 后仅提供一个本机题号。")
  // Batch stdout writes, keeping each logical line intact even when it exceeds the buffer.
  let chunk=""
  for(const {id,body} of topicDocuments(topic)){
    if(!id.startsWith("m-")||!uuid.test(id.slice(2)))throw new ToolError("笔记编号无效。")
    const text=clean(unpack(body,id,topic).body)
    let number=0
    for(const line of text.split(/\r\n?|\n/)){
      chunk+=id+"\t"+(++number)+"\t"+line+"\n"
      if(chunk.length>=16384){yield chunk;chunk=""}
    }
  }
  if(chunk)yield chunk
}
export function accessible(db:DatabaseSync,topic:string,target:unknown,scope:ReadScope) {
  if (scope==="project" || topic===target) return true
  if (scope!=="guide" || typeof target!=="string") return false
  const study = db.prepare("SELECT question FROM topics WHERE id=?").get(topic)
  return matchesGuide(study?.question) && !!db.prepare("SELECT 1 FROM topics WHERE id=? AND question=?").get(target,guideTitle)
}
export function save(db:DatabaseSync,topic:string,text:string,refs:string[]=[],sources:string[]=[],cue?:string,
                     imported?:{id:string,created:number}, links:ReadScope="project",research?:Record<string,unknown>,
                     afterCheckpoint?:number) {
  const lookup = refs.length ? db.prepare("SELECT topic FROM notes WHERE id=?") : undefined
  for (const ref of new Set(refs)) {
    const row = lookup!.get(ref)
    if (!(row ? accessible(db,topic,row.topic,links) : original(topic,ref,links)))
      throw new ToolError("找不到关联笔记。可在正文自由提及，或核对编号。")
  }
  const provenance = references(db,sources)
  const id = imported?.id ?? "m-"+randomUUID(), created = imported?.created ?? Date.now()
  const meta = {id,topic,created:new Date(created).toISOString(),refs,sources:provenance,
    cue:cue===undefined ? undefined : singleLine(cue),research,afterCheckpoint}
  const body = header+JSON.stringify(meta).replaceAll("--","\\u002d\\u002d")+separator+clean(text)
  const path = filename(id), hash=digest(body)
  if(check(path) && (!imported || digest(readFileSync(path))!==hash))
    throw new ToolError("发现同名且内容不同的本地文件，未覆盖。")
  db.prepare("INSERT INTO notes VALUES(?,?,?,?,?,?)")
    .run(id,topic,created,hash,JSON.stringify(refs),JSON.stringify(sources))
  db.prepare("INSERT INTO note_documents VALUES(?,?,1)").run(id,body)
  return {id,path}
}
export function noteHint(db:DatabaseSync,topic:string,id:string,explicit=false,metadata?:(meta:any)=>void):Hint|undefined {
  try {
    const row=db.prepare(`SELECT n.*, d.markdown FROM notes n JOIN note_documents d ON n.id=d.id
      WHERE n.id=? AND n.topic=? AND octet_length(d.markdown)<=?`).get(id,topic,explicit?2097152:65536)
    if(!row)return
    const path=filename(id)
    if(check(path) ? digest(readFileSync(path))!==row.hash : !explicit)return
    const {body,meta}=documentRow(db,row)
    clean(topic)
    const text=clean(body)
    metadata?.(meta)
    if (meta.cue!==undefined) return {hint:singleLine(meta.cue),kind:"cue",untrusted:true}
    const hint = excerpt(text)
    if (hint) return {hint:singleLine(hint),kind:"excerpt",untrusted:true}
  } catch { return }
}
export function read(db:DatabaseSync|undefined,topic:string,id:string,scope:ReadScope) {
  const row = db?.prepare("SELECT n.*,d.markdown FROM notes n LEFT JOIN note_documents d ON d.id=n.id WHERE n.id=?").get(id)
  if (db && row && !accessible(db,topic,row.topic,scope)) throw new ToolError("找不到该笔记或本题资料。")
  if (!db || !row) {
    const old = original(topic,id,scope)
    if (!old) throw new ToolError("找不到该笔记或本题资料。")
    if ("source" in old && old.source) return {...old,version:version(old.source)}
    return old
  }
  const path = filename(id)
  const {body,meta:info,sources:verified}=documentRow(db,row)
  const files=new Map<string,string>()
  const sources=verified.map((source:Record<string,unknown>)=>({...source,version:version(source,files)}))
  const present=check(path)
  const edited=present && digest(readFileSync(path))!==row.hash
  return {id,topic:row.topic,path,edited,text:body,
    ...(info.research?{research:info.research,untrusted:true}:{}),
    ...(!present?{mirrorMissing:true}:edited?{mirrorWarning:"Markdown 副本已另改，返回 SQLite 原文，手改内容保留在 path。"}:{}),
    refs:info.refs,sources}
}

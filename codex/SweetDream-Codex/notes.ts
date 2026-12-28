import { readFileSync } from "node:fs"
import { isAbsolute, join } from "node:path"
import { randomUUID } from "node:crypto"
import type { DatabaseSync } from "node:sqlite"
import { check, digest, dirs, gapLocations, filename, storedDocument, topicDocuments } from "./project.ts"
import { uuid } from "./wire.mjs"
export { filename } from "./project.ts"
import { original } from "./legacy.ts"
import { guideTitle, matchesGuide } from "./guide.mjs"
import type { ReadScope } from "./recall.ts"
import { ToolError } from "./stdio.ts"

const secret = /(?:sk-|github_pat_|gh[pousr]_|glpat-|xox[baprs]-|AKIA|AIza|sd8_)[\w.-]{6,}|BEGIN [^\n]*PRIVATE KEY|(?:password|passwd|token|cookie|authorization|api[_ -]?key|secret|密码|密钥|令牌)["']?\s*[:=：]|bearer\s+\S{4,}/i
export function clean(text:string) {
  if (!text.trim()) throw new ToolError("文本不能为空。")
  if (secret.test(text.normalize("NFKC")) || /[\0\u202a-\u202e\u2066-\u2069]/.test(text))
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
export function verify(db:DatabaseSync,scope:string,path:string,quote:string) {
  const bytes = document(scope,clean(path))
  const text = bytes.toString("utf8").replace(/\r\n?/g,"\n")
  const needle = clean(quote).replace(/\r\n?/g,"\n")
  const at = text.indexOf(needle)
  if (at<0) throw new ToolError("未找到逐字引文。")
  const first = text.slice(0,at).split("\n").length
  const last = first + needle.replace(/\n$/,"").split("\n").length - 1
  const hash = digest(bytes)
  const id = "s-"+digest(JSON.stringify([scope,path,hash,first,last,needle]))
  db.prepare("INSERT OR IGNORE INTO sources VALUES(?,?,?,?,?,?)").run(id,scope,path,hash,first,last)
  return {id,scope,path,hash,first,last,repeated:text.indexOf(needle,at+1)>=0}
}
function reference(db:DatabaseSync,id:string) {
  const row = db.prepare("SELECT * FROM sources WHERE id=?").get(id)
  if (!row) throw new ToolError("没有该来源编号。")
  return row
}
function version(row:Record<string,unknown>) {
  try { return digest(document(String(row.scope),String(row.path)))===row.hash?"unchanged":"changed" }
  catch { return "unavailable" }
}
export const hintLength = 96
export type Hint = {hint:string,kind:"cue"|"excerpt",untrusted:true}
function singleLine(value:unknown) {
  if (typeof value!=="string" || /[\p{Cc}\p{Cs}\p{Zl}\p{Zp}]/u.test(value) || Array.from(value).length>hintLength)
    throw new ToolError("概括只能写一行，最多 96 个字符。")
  return clean(value)
}
const header = "<!-- SweetDream ", separator = " -->\n\n"
// Expose only original lines, in insertion order. The caller chooses how and what to search.
export function* topicLines(args:string[]) {
  const [topic]=args
  if(args.length!==1 || !uuid.test(topic))throw new ToolError("请在 --notes 后仅提供一个本机题号。")
  // Batch stdout writes, keeping each logical line intact even when it exceeds the buffer.
  let chunk=""
  for(const {id,body} of topicDocuments(topic)){
    const end=body.indexOf(separator)
    const meta=body.startsWith(header)&&end>=0?JSON.parse(body.slice(header.length,end)):null
    if(!id.startsWith("m-")||!uuid.test(id.slice(2))||meta?.id!==id||meta.topic!==topic)
      throw new ToolError("笔记编号或课题与正文不符。")
    const text=clean(body.slice(end+separator.length))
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
  for (const ref of refs) {
    const row = db.prepare("SELECT topic FROM notes WHERE id=?").get(ref)
    if (!(row ? accessible(db,topic,row.topic,links) : original(topic,ref,links)))
      throw new ToolError("找不到关联笔记。可在正文自由提及，或核对编号。")
  }
  const provenance = sources.map(s=>reference(db,s))
  const id = imported?.id ?? "m-"+randomUUID(), created = imported?.created ?? Date.now()
  const meta = {id,topic,created:new Date(created).toISOString(),refs,sources:provenance,
    cue:cue===undefined ? undefined : singleLine(cue),research,afterCheckpoint}
  const body = header+JSON.stringify(meta).replaceAll("--","\\u002d\\u002d")+separator+clean(text)
  const path = filename(id)
  if(check(path) && (!imported || digest(readFileSync(path))!==digest(body)))
    throw new ToolError("发现同名且内容不同的本地文件，未覆盖。")
  db.prepare("INSERT INTO notes VALUES(?,?,?,?,?,?)")
    .run(id,topic,created,digest(body),JSON.stringify(refs),JSON.stringify(sources))
  db.prepare("INSERT INTO note_documents VALUES(?,?,1)").run(id,body)
  return {id,path}
}
function excerpt(text:string) {
  let header:string|undefined
  for (const line of text.split(/[\r\n\u0085\u2028\u2029]/)) {
    const value = line.trim().replace(/^(?:#{1,6}|[-*+>])\s+/,"").replace(/\s+/g," ")
    if (!value || /^(?:<!--|\x60\x60\x60|~~~)/.test(value) || !/[\p{L}\p{N}\p{Sm}]/u.test(value)) continue
    if(/^#{1,6}\s/.test(line.trim())){header??=value;continue}
    const chars = Array.from(value)
    return chars.length<=hintLength ? value : chars.slice(0,hintLength-1).join("")+"…"
  }
  if(header)return Array.from(header).slice(0,96).join("")
}
export function noteHint(db:DatabaseSync,topic:string,id:string,explicit=false,metadata?:(meta:any)=>void):Hint|undefined {
  try {
    const row = db.prepare("SELECT hash,sources,refs FROM notes WHERE id=? AND topic=?").get(id,topic)
    if (!row || typeof row.sources!=="string") return
    const body = storedDocument(db,id,row.hash)
    if (Buffer.byteLength(body)>(explicit?2*1024*1024:64*1024)) return
    const path=filename(id)
    // A moved or edited file remains excluded from unsolicited suggestions.
    if(check(path) ? digest(readFileSync(path))!==row.hash : !explicit)return
    const end = body.indexOf(separator)
    if (!body.startsWith(header) || end<0) return
    const meta = JSON.parse(body.slice(header.length,end))
    const sources = JSON.parse(row.sources)
    if (meta.id!==id || meta.topic!==topic || JSON.stringify(meta.refs)!==row.refs || !Array.isArray(sources) ||
        !Array.isArray(meta.sources) || meta.sources.length!==sources.length) return
    for (const [i,key] of sources.entries()) {
      if (typeof key!=="string" || !/^s-[a-f0-9]{64}$/.test(key) || meta.sources[i]?.id!==key) return
      reference(db,key)
    }
    clean(topic)
    const text = clean(body.slice(end+separator.length))
    metadata?.(meta)
    if (meta.cue!==undefined) return {hint:singleLine(meta.cue),kind:"cue",untrusted:true}
    const hint = excerpt(text)
    if (hint) return {hint:singleLine(hint),kind:"excerpt",untrusted:true}
  } catch { return }
}
export function read(db:DatabaseSync|undefined,topic:string,id:string,scope:ReadScope) {
  const row = db?.prepare("SELECT * FROM notes WHERE id=?").get(id)
  if (db && row && !accessible(db,topic,row.topic,scope)) throw new ToolError("找不到该笔记或本题资料。")
  if (!db || !row) {
    const old = original(topic,id,scope)
    if (!old) throw new ToolError("找不到该笔记或本题资料。")
    if ("source" in old && old.source) return {...old,version:version(old.source)}
    return old
  }
  const path = filename(id)
  const body = storedDocument(db,id,row.hash)
  const end=body.indexOf(separator)
  const info=body.startsWith(header)&&end>=0 ? JSON.parse(body.slice(header.length,end)) : {}
  const sources = JSON.parse(String(row.sources)).map((key:string)=>{
    const source = reference(db,key)
    return {...source,version:version(source)}
  })
  const present=check(path)
  const edited=present && digest(readFileSync(path))!==row.hash
  return {id,topic:row.topic,path,edited,text:body.slice(body.indexOf("\n\n")+2),
    ...(info.research?{research:info.research,untrusted:true}:{}),
    ...(!present?{mirrorMissing:true}:edited?{mirrorWarning:"Markdown 副本已另改，返回 SQLite 原文，手改内容保留在 path。"}:{}),
    refs:JSON.parse(String(row.refs)),sources}
}

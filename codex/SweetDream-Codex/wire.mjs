// Identical on both sides. Accept research records only, never tool calls or paths to fetch.
export const VERSION="0.8.1"
export const uuid=/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/
export class Rejected extends Error {}
export function must(ok,message="同步记录格式无效。"){if(!ok)throw new Rejected(message)}
export function record(x,keys){
  must(x&&typeof x==="object"&&!Array.isArray(x)&&Object.keys(x).every(k=>keys.includes(k)))
}
const privateText=/(?:sk-|github_pat_|gh[pousr]_|glpat-|xox[baprs]-|AKIA|AIza|sd8_)[\w.-]{6,}|BEGIN [^\n]*PRIVATE KEY|(?:password|passwd|token|cookie|authorization|api[_ -]?key|secret|密码|密钥|令牌)["']?\s*[:=：]|bearer\s+\S{4,}/i
const control=/[\0\u202a-\u202e\u2066-\u2069\p{Cs}]/u
const session=/\b(?:run|ticket)\b[\s"\x27\\]*[:=][\s"\x27\\]*[\da-f-]{32,}/i
export function unsafeText(s,portable=false){
  const normalized=s.normalize("NFKC")
  return control.test(s)||privateText.test(normalized)||(portable&&session.test(normalized))
}
export const singleLine=x=>typeof x==="string"&&x.length<=192&&!/[\p{Cc}\p{Cs}\p{Zl}\p{Zp}]/u.test(x)&&Array.from(x).length<=96
export function safe(value,max=256000){
  must(typeof value==="string"&&value.trim()&&value.length<=max,"请检查研究文本的长度。")
  must(!unsafeText(value,true),"请先移除凭据或隐藏控制字符。")
  return value
}
export function oneLine(x){
  must(singleLine(x),"回看理由限一行，最多 96 个字符。")
  return safe(x)
}
function time(t){must(Number.isSafeInteger(t)&&t>0&&t<=Date.now()+300000);return t}
function id(x){must(typeof x==="string"&&uuid.test(x));return x}
function source(x){
  record(x,["id","scope","path","hash","first","last"])
  must(typeof x.id==="string"&&typeof x.hash==="string"&&/^s-[a-f0-9]{64}$/.test(x.id)&&/^[a-f0-9]{64}$/.test(x.hash)&&["math","gap"].includes(x.scope))
  must(Number.isSafeInteger(x.first)&&x.first>=1&&Number.isSafeInteger(x.last)&&x.last>=x.first)
  must(/\.md$/i.test(safe(x.path,1024))&&!x.path.split(/[\\/]/).some(p=>!p||/[:\0]|[. ]$/.test(p)))
  return {id:x.id,scope:x.scope,path:x.path,hash:x.hash,first:x.first,last:x.last}
}
export function studyRow(x){
  record(x,["id","question","checkpoint","updated","checkpointAt"])
  const at=x.checkpoint==null?0:time(x.checkpointAt??x.updated)
  must(at<=x.updated)
  return {id:id(x.id),question:x.question==null?null:safe(x.question),checkpoint:x.checkpoint==null?null:safe(x.checkpoint),updated:time(x.updated),checkpointAt:at}
}
export function noteRow(x){
  record(x,["id","study","body","created","refs","sources","cue"])
  must(Array.isArray(x.refs)&&x.refs.length<=1024&&!x.refs.includes(x.id))
  const src=x.sources??[]
  must(Array.isArray(src)&&src.length<=256)
  return {id:id(x.id),study:id(x.study),created:time(x.created),body:safe(x.body),refs:x.refs.map(id),
    cue:x.cue==null?null:oneLine(x.cue),sources:src.map(source)}
}
export async function sha(s){
  const b=await crypto.subtle.digest("SHA-256",new TextEncoder().encode(s))
  return Array.from(new Uint8Array(b),x=>x.toString(16).padStart(2,"0")).join("")
}
export function sameQuestion(a,b){
  must(a.question===b.question,"同一编号的原题不同，已保留两边记录。")
  must(a.checkpointAt!==b.checkpointAt||a.checkpoint===b.checkpoint,"同一时刻的断点不同，已保留两边记录。")
}
export function chunk(x){
  record(x,["studies","notes"])
  for(const a of [x.studies,x.notes]) must(Array.isArray(a)&&a.length<=12&&new Set(a.map(i=>i?.id)).size===a.length)
  return {studies:x.studies.map(studyRow),notes:x.notes.map(noteRow)}
}
export function excerpt(text){
  let heading
  for(const raw of text.split(/[\r\n\u0085\u2028\u2029]/)){
    const line=raw.trim()
    const v=line.replace(/^(?:#{1,6}|[-*+>])\s+/,"").replace(/\s+/g," ")
    if(!v||/^(?:<!--|\x60\x60\x60|~~~)/.test(v)||!/[\p{L}\p{N}\p{Sm}]/u.test(v))continue
    if(/^#{1,6}\s/.test(line)){heading??=v;continue}
    const chars=Array.from(v)
    return chars.length<=96?v:chars.slice(0,95).join("")+"…"
  }
  if(heading)return Array.from(heading).slice(0,96).join("")
}
export function hint(row,explicit=false){
  try{
    if(!row||(!explicit&&row.body.length>65536))return
    safe(row.body)
    const value=row.cue??excerpt(row.body)
    if(value)return {topic:row.study,id:row.id,kind:row.cue!=null?"cue":"excerpt",hint:oneLine(value),untrusted:true}
  }catch{return}
}
// Extension to 0.8.1. Revision and note hash prevent silent replacements and stale summaries.
export function captionRow(row){
  record(row,["id","hash","revision","summary"])
  must(typeof row.hash==="string"&&/^[0-9a-f]{64}$/.test(row.hash)&&Number.isSafeInteger(row.revision)&&row.revision>0)
  return {id:id(row.id),hash:row.hash,revision:row.revision,summary:oneLine(row.summary)}
}
export function newer(next,old){
  if(!old)return true
  must(next.hash===old.hash,"概括对应的笔记版本不一致。")
  must(next.revision!==old.revision||next.summary===old.summary,"同一版有两条不同概括。请核对后另存新版。")
  return next.revision>old.revision
}
export function described(item,caption){
  if(!item||!caption)return item
  const {summary,revision}=captionRow(caption)
  return {...item,kind:"summary",hint:summary,revision,untrusted:true}
}

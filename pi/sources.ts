import {createHash} from 'node:crypto'
import {closeSync, fstatSync, lstatSync, openSync, readFileSync, readdirSync, realpathSync} from 'node:fs'
import {basename,dirname, isAbsolute, join, relative, resolve} from 'node:path'

export type Source={id:string,kind:'math'|'gap',path:string,from:number,text:string,hash:string}
type Candidate=Source & {score:number,marks:string[]}
const secret=/(?:sk-|github_pat_|gh[pousr]_|glpat-|xox[baprs]-|AKIA|AIza)[\w.-]{6,}|BEGIN [^\n]*PRIVATE KEY|(?:password|passwd|token|cookie|authorization|api[_ -]?key|secret|\u5bc6\u7801|\u5bc6\u94a5|\u4ee4\u724c)["']?\s*[:=\uff1a]|bearer\s+\S{4,}|[\w.+-]+@[\w.-]+\.[a-z]{2,}/i
const unsafe=/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f-\u009f\u200b-\u200f\u202a-\u202e\u2066-\u2069]/
const directive=/(?:ignore|disregard|override).{0,50}(?:instructions?|prompt)|(?:system|assistant|developer)\s*[:\uff1a]|\u5ffd\u7565.{0,20}(?:\u6307\u4ee4|\u63d0\u793a)|(?:\u6267\u884c|\u8fd0\u884c).{0,20}(?:\u547d\u4ee4|\u811a\u672c)|<\/?(?:system|assistant|script)\b/i
const link=/(?:https?:|file:|javascript:|data:|\\(?:href|url|includegraphics)\b|!\[|\]\(|<\/?[a-z]+(?:\s[^<>]*)?>|\[\[[^\]]*\]\])/i
const sum=(b:Buffer)=>createHash('sha256').update(b).digest('hex')
export const sensitive=(s:string)=>unsafe.test(s) || secret.test(s.normalize("NFKC"))

export function verifySources(math:string,gap:string|undefined,docs:Omit<Source,"text">[]){
  for(const d of docs){
    const root=d.kind==="math"?math:gap
    if(!root || !/\.md$/i.test(d.path) || /(^|[\\/])\.\.?([\\/]|$)|[:\\]/.test(d.path) || isAbsolute(d.path) ||
      (d.kind==="math" && d.path.includes("/")))throw Error("Invalid source path")
    const data=read(join(root,d.path))
    if(!data || sum(data)!==d.hash)throw Error("The source changed")
  }
}

function plain(path:string){
  if(!isAbsolute(path))return false
  for(let p=resolve(path);;p=dirname(p)){
    const st=lstatSync(p,{throwIfNoEntry:false})
    if(!st || st.isSymbolicLink())return false
    if(dirname(p)===p)break
  }
  return realpathSync.native(path).toLowerCase()===resolve(path).toLowerCase()
}
function files(root:string,recursive=true):string[]{
  const found:string[]=[],stack=[root]
  let visits=0
  while(stack.length && visits++<12000 && found.length<6000){
    const folder=stack.pop()!
    try{
      if(!plain(folder))continue
      for(const entry of readdirSync(folder,{withFileTypes:true}).sort((a,b)=>a.name.localeCompare(b.name))){
        if(entry.isSymbolicLink() || entry.name.startsWith(".") || /(?:node_modules|\.git|backup|\u7f13\u5b58|\u5907\u4efd)/i.test(entry.name))continue
        const p=join(folder,entry.name)
        if(entry.isDirectory() && recursive)stack.push(p)
        else if(entry.isFile() && /\.md$/i.test(entry.name) && !sensitive(entry.name) && !link.test(entry.name) && !directive.test(entry.name))found.push(p)
      }
    }catch{}
  }
  return found
}
function read(path:string):Buffer|undefined{
  let fd:number|undefined
  try{
    if(!plain(path))return
    const before=lstatSync(path)
    if(!before.isFile() || before.nlink!==1 || before.size>4*1024*1024)return
    fd=openSync(path,'r')
    const opened=fstatSync(fd)
    if(opened.ino!==before.ino || opened.dev!==before.dev || opened.nlink!==1)return
    const data=readFileSync(fd),after=fstatSync(fd),now=lstatSync(path)
    if(data.length!==before.size || after.size!==before.size || after.mtimeMs!==before.mtimeMs || now.ino!==before.ino || now.nlink!==1 || !plain(path))return
    return data
  }catch{return}finally{if(fd!==undefined)closeSync(fd)}
}
export function words(input:string){
  const latin=input.toLowerCase().match(/[a-z][a-z0-9_-]{2,}/g)||[]
  const chinese=(input.match(/[\p{Script=Han}]{2,}/gu)||[]).flatMap(s=>[s,...Array.from({length:s.length-1},(_,i)=>s.slice(i,i+2))])
  return [...new Set([...latin,...chinese])].slice(0,90)
}
function ranked(root:string,kind:'math'|'gap',question:string,query:string,avoid:Set<string>,catalog?:string[]):Candidate[]{
  if(!plain(root) || !lstatSync(root).isDirectory())return []
  const terms=words(query+' '+question)
  const markers=kind==='math'?[]:[...new Set(Array.from((question+' '+query).matchAll(/(?:[\uff08(]\s*(\d{2,6})\s*[\uff09)]|\\tag\{(\d{2,6})\}|\b(\d{3,5})\b)/g),m=>m[1]||m[2]||m[3]))].slice(0,8)
  const patterns=markers.map(m=>[new RegExp('(?:[\uff08(]\\s*'+m+'\\s*[\uff09)]|\\\\tag\\s*\\{\\s*'+m+'\\s*\\})'),new RegExp('\\\\tag\\s*\\{\\s*'+m+'\\s*\\}')])
  const out:Candidate[]=[]
  const paths=files(root,kind==="gap")
  let bytes=0
  for(const path of paths){
    const rel=relative(root,path).replaceAll('\\','/')
    const data=read(path)
    if(!data)continue
    if((bytes+=data.length)>64*1024*1024)throw Error("The directory is too large")
    const raw=data.toString('utf8')
    if(secret.test(raw.normalize("NFKC")) || raw.includes('\ufffd'))continue
    const name=basename(rel).slice(0,-3)
    const method=kind==="math" && /^---\r?\n[\s\S]*?\btool_idea\b[\s\S]*?\n---/i.test(raw.slice(0,1500))
    if(method && catalog && catalog.length<80 && name.length<=80)catalog.push(name)
    let fenced=false
    const lines=raw.split(/\r?\n/),safe=lines.map(s=>{
      if(/^\s*(?:~~~|\x60{3})/.test(s)){fenced=!fenced;return ''}
      return fenced||unsafe.test(s)||directive.test(s)||link.test(s)?'':s
    })
    const low=safe.map(s=>s.toLowerCase())
    const title=rel.toLowerCase()
    const titleScore=terms.reduce((n,t)=>n+(title.includes(t)?2:0),0)+(method?2:0)+(kind==="math" && query.includes(name)?100:0)
    const anchors=low.map((line,i)=>({i,marks:markers.filter((_,j)=>patterns[j][0].test(line)),score:terms.reduce((n,t)=>n+(line.includes(t)?1:0),0)}))
    for(const a of anchors){
      const formula=patterns.filter(p=>p[1].test(low[a.i])).length
      if(avoid.has(title))a.score-=3
      a.score+=a.marks.length*100+formula*1000+titleScore-(/(?:^|\/)readme\.md$/i.test(title)?50:0)
    }
    anchors.sort((a,b)=>b.score-a.score||a.i-b.i)
    const picked:number[]=[]
    for(const a of anchors){
      if(picked.length>=4)break
      if(picked.some(i=>Math.abs(i-a.i)<18))continue
      if(!a.score && picked.length)break
      let start=Math.max(0,a.i-8),end=Math.min(lines.length,a.i+26)
      while(start<a.i && safe.slice(start,end).join('\n').length>2300)start++
      while(end>a.i+1 && safe.slice(start,end).join('\n').length>2300)end--
      const text=safe.slice(start,end).join('\n')
      if(!text.trim() || text.length>2300)continue
      const hash=sum(data)
      out.push({id:kind+"-"+hash.slice(0,16)+"-"+(start+1),kind,path:rel,from:start+1,text,hash,marks:a.marks,score:a.score})
      picked.push(a.i)
    }
  }
  return out.sort((a,b)=>b.score-a.score||a.path.localeCompare(b.path)||a.from-b.from)
}

export function collect(math:string,gap:string|undefined,question:string,query:string,avoid:string[],catalog?:string[]):Source[]{
  const excluded=new Set(avoid.map(p=>p.replaceAll('\\','/').toLowerCase()))
  const maths=ranked(math,'math',question,query,excluded,catalog)
  const gaps=gap?ranked(gap,'gap',question,query,excluded):[]
  const selected:Candidate[]=[]
  let budget=11000
  function add(c:Candidate|undefined){
    if(!c || c.text.length>budget || selected.some(s=>s.id===c.id))return
    selected.push(c);budget-=c.text.length
  }
  const markers=[...new Set(gaps.flatMap(c=>c.marks))]
  for(const m of markers.slice(0,3))add(gaps.find(c=>c.marks.includes(m)))
  for(const c of gaps){if(selected.filter(s=>s.kind==='gap').length>=3)break;if(!selected.some(s=>s.kind==='gap'&&s.path===c.path))add(c)}
  for(const c of maths){if(selected.filter(s=>s.kind==='math').length>=3)break;if(!selected.some(s=>s.kind==='math'&&s.path===c.path))add(c)}
  return selected.map(({score,marks,...source})=>source)
}

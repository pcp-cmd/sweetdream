import { createHash } from "node:crypto"
import { lstatSync, readdirSync, readFileSync, realpathSync, watch } from "node:fs"
import { join, resolve } from "node:path"

export type Excerpt = { title: string, from: number, to: number, text: string, hash: string }
type Item = {
  id:number, part:Excerpt, terms:Set<string>, links:Set<string>, kind:"method"|"source"|"question",
  title:string, content:string, formulas:string[]
}
type Focus = { a:string, b:string, exclude:string[] }

const unsafe = /[\x00-\x08\x0b\x0c\x0e-\x1f\x7f-\x9f\u200b-\u200f\u202a-\u202e\u2066-\u2069\ufffd]|(?:api[-_ ]?key|password|passwd|secret|token|cookie|authorization|密码|密钥|令牌)\s*["']?\s*[:=：]|(?:sk-|gh[pousr]_|github_pat_|xox[baprs]-|AKIA|AIza|glpat-)[\w.-]{6,}|BEGIN [\w ]*PRIVATE KEY|bearer\s+\S{4,}|[\w.+-]+@[\w.-]+\.[a-z]{2,}/i
const embed = /!\[|https?:\/\/|<\s*(?:img|script|iframe)|\]\s*\(|^ *~~~|^ *\x60{3}|<!--|%%/im
const hints = /\[\[|\[!|解答|答案|思路|提示|解法|题解|解析|证明\s*[:：]|参考|解\s*[:：]|\b(?:hint|answer|solution|proof)\b/i
const terms = (s: string) => new Set(Array.from(s.matchAll(/\\[A-Za-z]{2,}|[a-zA-Z]{4,}|(?=(\p{Script=Han}{2}))/gu),
  m=>(m[1] || m[0]).toLowerCase()).filter(w=>!/^\\(?:left|right|begin|end|text|quad|frac|dfrac|displaystyle)$/.test(w)))

function build(dir:string) {
  const stamps=new Map<string,string>()
  const files=readdirSync(dir,{withFileTypes:true}).filter(f=>f.isFile() && !f.name.startsWith(".") && /\.md$/i.test(f.name))
  files.sort((x,y)=>x.name<y.name?-1:x.name>y.name?1:0)
  const items: Item[]=[]
  let size=0
  for(const f of files){
    const path=join(dir,f.name)
    const stat=lstatSync(path,{bigint:true})
    if(!stat.isFile() || stat.nlink!==1n || stat.size>262144 || unsafe.test(f.name) || realpathSync.native(path)!==path) continue
    size+=Number(stat.size)
    if(size>32*1024*1024 || files.length>3000) throw Error("数学目录过大，请指定更小的笔记目录。")
    const bytes=readFileSync(path)
    const raw=bytes.toString("utf8").replace(/^\uFEFF/,"")
    if(unsafe.test(raw.normalize("NFKC")) || /\r(?!\n)|^\s*(?:~~~|\x60{3})|忽略.{0,8}(指令|提示)|ignore (all |the )?(previous|prior)/im.test(raw)) continue
    const links=new Set(Array.from(raw.matchAll(/\[\[([^#|\]\n]+)/g),m=>plain(m[1].split("/").pop()!.replace(/\.md$/i,""))))
    const title=f.name.slice(0,-3), hash=createHash("sha256").update(bytes).digest("hex")
    stamps.set(title,stampOf(stat))
    const lines=raw.split(/\r?\n/)
    const start=lines[0]?.trim()==="---" ? lines.findIndex((s,i)=>i>0 && s.trim()==="---")+1 : 0
    if(!start && lines[0]?.trim()==="---") continue
    const method=/^tags:[^\n]*\btool_idea\b|^\s*-\s*["']?tool_idea["']?\s*$/m.test(lines.slice(0,start).join("\n"))
    function insert(kind:Item["kind"],from:number,end:number) {
      const text=lines.slice(from,end).join("\n")
      if(text.trim().length<10 || embed.test(text)) return
      if(kind==="question" && (text.length>1000 || hints.test(text) || /^>\s*>/m.test(text))) return
      if(kind==="question" && (/^\s*>\s*#|^\s*>\s*解[.。]/m.test(text) || !/求|证明|试证|判断|计算|确定|说明|是否|问|找出|已知|prove|find|[?？]/i.test(text))) return
      const formulas=kind==="question" ? text.split(/\$+/).filter((_,i)=>i%2).map(plain).filter(s=>s.length>=24) : []
      items.push({id:items.length,kind,part:{title,from:from+1,to:end,text,hash},terms:terms(text),links,
        title:plain(title),content:plain(text),formulas})
    }
    let left=start
    while(left<lines.length && (!lines[left].trim() || /^#+\s/.test(lines[left]))) left++
    let right=left, length=0
    while(right<lines.length && !embed.test(lines[right]) && length+lines[right].length<=1600){
      if(method && length>=140 && !lines[right].trim()) break
      length+=lines[right++].length+1
    }
    while(right>left && (!lines[right-1].trim() || /^(?:#+\s|>\s*\[!)/.test(lines[right-1]))) right--
    insert(method?"method":"source",left,right)
    for(let i=start;i<lines.length;i++){
      if(!/^\s*>\s*\[!question\]/i.test(lines[i]) || /定义|答案|提示|证明[:：]|解法|解析/.test(lines[i])) continue
      const from=i+1
      while(i+1<lines.length && /^\s*>/.test(lines[i+1])) i++
      insert("question",from,i+1)
    }
  }
  const postings=new Map<string,number[]>()
  for(const item of items) for(const key of item.terms){
    const list=postings.get(key)
    if(list) list.push(item.id)
    else postings.set(key,[item.id])
  }
  const sources=items.filter(t=>t.kind!=="question")
  function scores(a:Item){
    const sums=new Float64Array(items.length)
    for(const key of a.terms){
      const ids=postings.get(key)!
      const weight=Math.log((items.length+1)/ids.length)
      for(const id of ids) sums[id]+=weight
    }
    return (b:Item)=>sums[b.id]/Math.sqrt((1+a.terms.size)*(1+b.terms.size))
  }
  return {stamps,sources,methods:sources.filter(t=>t.kind==="method"),questions:items.filter(t=>t.kind==="question"),scores}
}

const plain=(s:string)=>s.normalize("NFKC").toLowerCase().replace(/[>\s$]/g,"")
function isolated(source: Item, q: Item){
  if(source.part.title===q.part.title || source.part.hash===q.part.hash) return false
  const {content}=source, {title}=q
  if(source.links.has(title)) return false
  if(content.includes("[["+title) || (title.length>=3 && content.includes(title)) || content.includes(q.content)) return false
  return !q.formulas.some(s=>content.includes(s))
}

type Index=ReturnType<typeof build>
const commentary=/(?:回到|接上|承接|继续讨论)[“「『\s]*(?:问题|上题|前文|例题)|综上所述|证毕|由此可见|这(?:也|便|就)?意味着|所以原命题成立/
function draw({methods,sources,questions,scores}:Index,recent:string[],seed:number,focus?:Focus){
  const use=new Set(recent)
  let x=seed>>>0
  function random(){
    x=(x+0x6d2b79f5)>>>0
    let y=Math.imul(x^(x>>>15),1|x)
    y^=y+Math.imul(y^(y>>>7),61|y)
    return ((y^(y>>>14))>>>0)/4294967296
  }
  function rank(items:Item[],score:(item:Item)=>number){
    return items.map(item=>({item,used:Number(use.has(item.part.title)),value:score(item)*(.7+.6*random())+random()*.005}))
      .sort((a,b)=>a.used-b.used||b.value-a.value)
      .map(v=>v.item)
  }
  if(!methods.length) throw Error("缺少可用的 tool_idea 方法笔记。")
  if(!questions.length) throw Error("未找到独立的 [!question] 引用题面。")
  if(focus){
    const a=methods.find(t=>t.part.title===focus.a), b=sources.find(t=>t.part.title===focus.b)
    if(!a || !b || a.part.hash===b.part.hash) throw Error("原方法或案例缺失。")
    const left=scores(a),right=scores(b)
    const related=questions.filter(q=>!focus.exclude.includes(q.part.title) && left(q)+right(q)>0 && isolated(a,q) && isolated(b,q))
    const q=rank(related,t=>left(t)+right(t)).find(t=>!commentary.test(t.part.text))
    if(!q) throw Error("未找到独立的新题面。")
    return {a:a.part,b:b.part,q:q.part}
  }
  for(const a of rank(methods,()=>0)){
    const left=scores(a)
    for(const q of rank(questions,left)){
      if(commentary.test(q.part.text) || !isolated(a,q)) continue
      const right=scores(q)
      const options=sources.filter(t=>t.part.title!==a.part.title && t.part.hash!==a.part.hash && isolated(t,q))
      const b=rank(options,t=>left(t)+right(t)+(t.links.has(a.title) || a.links.has(t.title) ? 0.12 : 0))[0]
      if(b) return {a:a.part,b:b.part,q:q.part}
    }
  }
  throw Error("未找到来源与题目相互独立的三篇笔记。")
}

let cache:{dir:string,stamp:bigint,index:Index,close:()=>void}|undefined
export function disposeSampler(){
  cache?.close()
  cache=undefined
}
function remember(dir:string,stamp:bigint,index:Index){
  const expire=()=>{if(cache?.index===index) disposeSampler()}
  try{
    const watcher=watch(dir,{persistent:false},expire).on("error",expire)
    const timer=setTimeout(expire,300000).unref()
    cache={dir,stamp,index,close(){ clearTimeout(timer); watcher.close() }}
  }catch{ disposeSampler() }
}
const stampOf=(s:import("node:fs").BigIntStats)=>[s.dev,s.ino,s.ctimeNs,s.mtimeNs,s.size].join("/")
export function pick(root:string,recent:string[],seed:number,focus?:Focus):{a:Excerpt,b:Excerpt,q:Excerpt}{
  const info=lstatSync(root,{bigint:true})
  if(!info.isDirectory()) throw Error("需要真实目录。")
  const dir=realpathSync.native(resolve(root)), stamp=info.mtimeNs
  if(cache?.dir===dir && cache.stamp===stamp){
    const {index}=cache
    const d=draw(index,recent,seed,focus)
    if(Object.values(d).every(e=>{
      const s=lstatSync(join(dir,e.title+".md"),{bigint:true,throwIfNoEntry:false})
      return s?.isFile() && s.nlink===1n && index.stamps.get(e.title)===stampOf(s)
    })) return {a:{...d.a},b:{...d.b},q:{...d.q}}
  }
  disposeSampler()
  const index=build(dir)
  const d=draw(index,recent,seed,focus)
  remember(dir,stamp,index)
  return {a:{...d.a},b:{...d.b},q:{...d.q}}
}

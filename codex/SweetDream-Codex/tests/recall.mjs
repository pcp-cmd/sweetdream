import {after,test} from "node:test"
import assert from "node:assert/strict"
import {dirname,join,resolve} from "node:path"
import {tmpdir} from "node:os"
import {spawnSync} from "node:child_process"
import {mkdirSync,mkdtempSync,readFileSync,rmSync,unlinkSync,writeFileSync} from "node:fs"

const root=mkdtempSync(join(tmpdir(),"sd-recall-"))
after(()=>{
  assert.equal(dirname(root),resolve(tmpdir()))
  rmSync(root,{recursive:true,force:true,maxRetries:4})
})
const math=join(root,"math")
Object.assign(process.env,{SWEETDREAM_DATA_DIR:join(root,"local"),SWEETDREAM_MATH_DIR:math,SWEETDREAM_GAP_DIR:join(root,"gap")})
const {execute}=await import("../tools.ts")
const call=(name,args={})=>execute("dream_"+name,args,new AbortController().signal)

test("a new topic stays local unless project recall is requested, and cues lead back to the original",async()=>{
  const {run,goal,memories,cues}=await call("start")
  assert.deepEqual(cues,[])
  const cue="分母不同时，回来看这个反例"
  const text="两组均值的平均，一般不等于合并后的均值。"
  const saved=await call("note",{run,text,cue})
  assert.deepEqual(saved.cues,[])
  const expected={topic:goal.id,id:saved.id,hint:cue,kind:"cue",untrusted:true}
  assert.ok(readFileSync(join(memories,saved.id+".md"),"utf8").includes(cue))
  const other=await call("start")
  assert.deepEqual(other.cues,[])
  await assert.rejects(call("memory",{topic:other.goal.id,id:saved.id}))
  await assert.rejects(call("memory",{run:other.run,id:saved.id}))
  assert.deepEqual((await call("note",{run:other.run,checkpoint:"另题"})).cues,[])
  const project=await call("start",{history:"project"})
  assert.deepEqual(project.cues,[expected])
  const {topic,id}=project.cues[0]
  assert.equal((await call("memory",{topic,id})).text,text)
  assert.equal((await call("memory",{run:project.run,id})).text,text)
  assert.deepEqual((await call("note",{run:project.run,text:"新方向"})).cues,[expected])
  const resumed=await call("start",{resume:topic})
  assert.deepEqual(resumed.cues,[expected])
  assert.deepEqual((await call("note",{run:resumed.run,checkpoint:"继续"})).cues,[expected])
})

test("opting out suppresses recall while ordinary writing, source checks and stopping still work",async()=>{
  const first=await call("start")
  const saved=await call("note",{run:first.run,text:"已有思路"})
  await assert.rejects(call("start",{resume:first.goal.id,history:"off"}))
  const quiet=await call("note",{run:first.run,checkpoint:"暂停回看",history:"off"})
  assert.deepEqual(quiet.cues,[])
  const {run,cues}=await call("start",{history:"off"})
  assert.deepEqual(cues,[])
  await assert.rejects(call("note",{run,text:"关联",refs:[saved.id]}))
  await assert.rejects(call("note",{run,text:"扩大范围",history:"project"}))
  mkdirSync(math)
  writeFileSync(join(math,"题.md"),"仅核对这一句")
  const source=await call("verify",{run,scope:"math",path:"题.md",quote:"这一句"})
  const own=await call("note",{run,text:"独立想法",refs:[],sources:[source.id]})
  assert.deepEqual(own.cues,[])
  await assert.rejects(call("memory",{run}))
  await assert.rejects(call("memory",{run,id:own.id}))
  const paused=await call("note",{run,checkpoint:"留待下次",history:"off",refs:[],sources:[]})
  assert.deepEqual(paused.cues,[])
  assert.equal(paused.checkpoint,"留待下次")
  assert.equal((await call("stop",{run})).notes,1)
})

test("handwritten cues require a body and a safe single line of at most 96 Unicode code points",async()=>{
  const {run}=await call("start",{history:"topic"})
  const text="看支集", valid="𝑥".repeat(96)
  await assert.rejects(call("note",{run,checkpoint:"仅断点",cue:"不能单存"}))
  for(const cue of ["   ","一\n二","一\r二","一\u2028二","\u202e隐藏","token=private-credential",valid+"𝑦"])
    await assert.rejects(call("note",{run,text,cue,checkpoint:"不能保留"}))
  const saved=await call("note",{run,text,cue:valid})
  const {goal,notes}=await call("memory",{run})
  assert.equal(goal.checkpoint,null)
  assert.deepEqual(notes.map(n=>[n.id,n.hint,n.kind,n.untrusted]),[[saved.id,valid,"cue",true]])
})

test("a note without a cue yields a bounded first-line excerpt, leaving the full text intact",async()=>{
  const {run,goal}=await call("start")
  const line="𝑥".repeat(100)
  const text="\n\n"+line+"\n不要带入下一行"
  const {id}=await call("note",{run,text})
  const {cues}=await call("note",{run,checkpoint:"看上一步"})
  assert.equal(cues?.length,1)
  assert.deepEqual(cues.map(c=>[c.topic,c.id,c.kind,c.untrusted]),[[goal.id,id,"excerpt",true]])
  assert.match(cues[0].hint,/^𝑥{1,95}…$/u)
  assert.equal((await call("memory",{run,id})).text,text)
})

test("edited, missing and oversized files keep their directory entries without contributing hints",async()=>{
  const {run}=await call("start")
  const edited=await call("note",{run,text:"原文",cue:"原提示"})
  writeFileSync(edited.path,"手改后的文字")
  const missing=await call("note",{run,text:"将被移走"})
  unlinkSync(missing.path)
  const text="过大".repeat(12000)
  const large=await call("note",{run,text,cue:"大文件提示"})
  assert.deepEqual((await call("note",{run,checkpoint:"可继续保存"})).cues,[])
  const {notes}=await call("memory",{run})
  assert.deepEqual(notes.map(n=>n.id),[edited.id,missing.id,large.id])
  assert.ok(notes.every(n=>!n.hint))
  assert.equal((await call("memory",{run,id:edited.id})).edited,true)
  assert.equal((await call("memory",{run,id:edited.id})).text,"原文")
  const cached=await call("memory",{run,id:missing.id})
  assert.equal(cached.text,"将被移走")
  assert.equal(cached.mirrorMissing,true)
  assert.equal((await call("memory",{run,id:large.id})).text,text)
  assert.deepEqual((await call("note",{run,text:"仍可记录"})).cues,[])
})

test("automatic cues sample recent and earlier notes, while the directory keeps every locator",async()=>{
  const {run}=await call("start")
  const ids=[]
  for(let i=0;i<15;i++) ids.push((await call("note",{run,text:"线索 "+i})).id)
  const {cues}=await call("note",{run,checkpoint:"回顾"})
  assert.ok(Array.isArray(cues) && cues.length<=3)
  assert.equal(new Set(cues.map(c=>c.id)).size,cues.length)
  assert.ok(cues.some(c=>ids.slice(-3).includes(c.id)))
  assert.ok(cues.some(c=>ids.slice(0,-3).includes(c.id)))
  const {notes}=await call("memory",{run})
  assert.deepEqual(notes.map(n=>n.id),ids)
  assert.ok(notes.every(n=>Number.isFinite(n.created)))
  assert.deepEqual(notes.filter(n=>n.hint).map(n=>n.id),ids.slice(-12))
})

test("scope and note locators survive CLI restarts without exposing a writing credential",()=>{
  function invoke(action,input,success=true) {
    const result=spawnSync(process.execPath,["--experimental-strip-types","--disable-warning=ExperimentalWarning",
      resolve(import.meta.dirname,"../main.ts"),"dream_"+action],{encoding:"utf8",windowsHide:true,
      input:JSON.stringify(input),env:{...process.env,SWEETDREAM_DATA_DIR:join(root,"cli")},timeout:12000})
    assert.equal(result.status,success?0:1,result.stderr)
    return JSON.parse(result.stdout)
  }
  const a=invoke("start",{})
  const cue="条件 A -- B 发生变化时，再看这份草稿。"
  const note=invoke("note",{run:a.run,text:"甲\n\n乙",cue})
  invoke("note",{run:a.run,text:"不应保存",cue:a.run},false)
  const b=invoke("start",{history:"project"})
  assert.deepEqual(b.cues.map(c=>c.hint),[cue])
  assert.equal(invoke("note",{run:b.run,checkpoint:"留待下次"}).cues[0].id,note.id)
  const c=invoke("start",{history:"off"})
  assert.deepEqual(invoke("note",{run:c.run,text:"独立笔记"}).cues,[])
  invoke("memory",{run:c.run,id:note.id},false)
  const resume=invoke("start",{resume:b.goal.id})
  assert.deepEqual(resume.cues,[])
  invoke("note",{run:b.run,text:"过期"},false)
  assert.equal(invoke("memory",{topic:a.goal.id,id:note.id}).text,"甲\n\n乙")
  const active=invoke("start",{resume:a.goal.id,history:"project"})
  const run=active.run
  invoke("note",{run,history:"off",text:"坏来源",sources:["unknown"]},false)
  assert.equal(invoke("memory",{run,id:note.id}).text,"甲\n\n乙")
  assert.deepEqual(invoke("note",{run,history:"off",checkpoint:"不再回看"}).cues,[])
  assert.deepEqual(invoke("note",{run,text:"独立推进"}).cues,[])
  assert.deepEqual(invoke("note",{run,checkpoint:"仍关闭"}).cues,[])
  invoke("memory",{run},false)
  invoke("memory",{run,id:note.id},false)
  invoke("memory",{run,view:"checkpoints"},false)
  invoke("note",{run,text:"关联旧笔记",refs:[note.id]},false)
  assert.equal(invoke("stop",{run}).notes,2)
  const again=invoke("start",{resume:a.goal.id})
  assert.equal(again.cues[0].hint,"独立推进")
  assert.equal(invoke("memory",{run:again.run,id:note.id}).text,"甲\n\n乙")
  invoke("note",{run,text:"失效编号"},false)
  const docs=invoke("start",{question:"研究地图 · Topic A"})
  const f=invoke("note",{run:docs.run,text:"待核原文",cue:"【失效 2026-08】少了条件"})
  const map=invoke("note",{run:docs.run,text:"索引",cue:"【地图】查看假设",refs:[f.id]})
  const limited=invoke("start",{question:"Topic A",history:"guide"})
  assert.deepEqual(limited.cues.map(c=>c.id),[map.id,f.id])
  assert.equal(invoke("memory",{run:limited.run,id:f.id}).text,"待核原文")
  invoke("memory",{run:limited.run,id:note.id},false)
  invoke("note",{run:limited.run,text:"跨题关联",refs:[note.id]},false)
  invoke("note",{run:limited.run,text:"只记有效关联",refs:[f.id]})
  invoke("note",{run:limited.run,checkpoint:"关闭",history:"off"})
  invoke("memory",{run:limited.run,id:f.id},false)
  assert.deepEqual(invoke("note",{run:limited.run,text:"独立记录"}).cues,[])
})

test("alias notes and backlinks stay in the current topic",async()=>{
  const {run,goal}=await call("start")
  const old=await call("note",{run,text:"Family 198",cue:"original"})
  const link=await call("note",{run,text:"OpenAI198",cue:"alias",refs:[old.id]})
  for(const query of ["missing openai198",old.id,"alias"]){
    const page=await call("memory",{topic:goal.id,view:"index",query})
    assert.deepEqual(page.items.map(i=>i.id),[link.id])
  }
  const other=await call("start")
  assert.deepEqual((await call("memory",{run:other.run,view:"index",query:"openai198"})).items,[])
})

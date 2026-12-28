import {after,test} from "node:test"
import assert from "node:assert/strict"
import {basename,dirname,join,resolve} from "node:path"
import {tmpdir} from "node:os"
import {existsSync,mkdtempSync,readFileSync,realpathSync,rmSync,writeFileSync,unlinkSync} from "node:fs"
import {spawnSync} from "node:child_process"
import {DatabaseSync} from "node:sqlite"
import {randomUUID} from "node:crypto"

const parent=realpathSync(tmpdir()),root=mkdtempSync(join(parent,"sd-native-"))
after(()=>{
  const path=realpathSync(root)
  assert.equal(dirname(path),parent)
  assert.match(basename(path),/^sd-native-\w+$/)
  rmSync(path,{recursive:true,maxRetries:4})
})
Object.assign(process.env,{SWEETDREAM_DATA_DIR:root,SWEETDREAM_MATH_DIR:join(root,"math"),
  SWEETDREAM_GAP_DIR:join(root,"gap"),SWEETDREAM_GLOBAL:"1",SWEETDREAM_HISTORY_PROJECTS:"[]"})
const {file,digest}=await import("../project.ts")
const {execute}=await import("../tools.ts")
const call=(key,args)=>execute("dream_"+key,args,new AbortController().signal)
function cli(args,ok=true,dir=root){
  const r=spawnSync(process.execPath,["--experimental-strip-types","--disable-warning=ExperimentalWarning",
    resolve(import.meta.dirname,"../main.ts"),"--notes",...args],
    {windowsHide:true,timeout:30000,encoding:"utf8",maxBuffer:4*1024*1024,env:{...process.env,SWEETDREAM_DATA_DIR:dir}})
  assert.equal(r.status,ok?0:1,r.stderr)
  if(!ok){assert.match(r.stderr,/原文输出未完成/);assert.equal(r.stdout,"")}
  else assert.equal(r.stderr,"")
  return r.stdout
}
test("only a single existing UUID is accepted, without creating a library",async()=>{
  const missing=join(root,"missing")
  cli([randomUUID()],false,missing)
  assert(!existsSync(missing))
  for(const args of [[],["*"],["../"],[randomUUID(),"query"],[randomUUID()+"\n"],[randomUUID(),randomUUID()]])cli(args,false)
  const {run,goal}=await call("start",{question:"空题"})
  cli([run],false)
  cli([randomUUID()],false)
  assert.equal(cli([goal.id]),"")
})
test("a native stream contains only canonical lines and IDs in this topic, with no mirror publication",async()=>{
  const a=await call("start",{question:"原题",history:"topic"})
  const b=await call("start",{question:"另一题"})
  const body="第一行\t列二\r\n\r\n第三行🦋\r尾行\n"
  const n=await call("note",{run:a.run,text:body,cue:"不要打印这句话",checkpoint:"也不输出断点"})
  await call("note",{run:b.run,text:"不同课题的记录"})
  const last=await call("note",{run:a.run,text:"末条",refs:[n.id]})
  writeFileSync(n.path,"副本手改")
  unlinkSync(last.path)
  const db=new DatabaseSync(file)
  try{db.prepare("UPDATE note_documents SET pending=1 WHERE id=?").run(last.id)}finally{db.close()}
  const before=digest(readFileSync(file))
  const expected=["第一行\t列二","","第三行🦋","尾行",""].map((line,i)=>n.id+"\t"+(i+1)+"\t"+line+"\n").join("")
  assert.equal(cli([a.goal.id]),expected+last.id+"\t1\t末条\n")
  assert.equal(digest(readFileSync(file)),before)
  assert.equal(readFileSync(n.path,"utf8"),"副本手改")
  assert(!existsSync(last.path))
  assert((await call("memory",{run:a.run,id:n.id})).edited)
})
test("quiet calls preserve the checkpoint, links, corrections and explicit review",async()=>{
  const {run,goal}=await call("start",{question:"校准",history:"topic"})
  const old=await call("note",{run,text:"旧结果",cue:"设备一",research:{needs:["温度"],outcome:"blocked"},hints:false})
  const correction=await call("note",{run,text:"旧结果撤回",cue:"仪器失灵",hints:false,
    checkpoint:"要重测",research:{links:[{id:old.id,kind:"withdraws"}]}})
  assert.deepEqual(correction.cues,[])
  assert(!correction.review)
  const quiet=await call("start",{resume:goal.id,history:"topic",hints:false})
  assert.equal(quiet.goal.lastNote,correction.id)
  assert.equal(quiet.goal.checkpoint,"要重测")
  assert.deepEqual(quiet.cues,[])
  assert(!quiet.review)
  const current=quiet.run
  assert.equal((await call("memory",{run:current,id:old.id})).reviewNeeded.by,correction.id)
  assert((await call("memory",{run:current,view:"research"})).review)
  assert.deepEqual((await call("note",{run:current,checkpoint:"等检查",hints:false})).cues,[])
  assert((await call("note",{run:current,checkpoint:"再核对"})).cues.length>0)
  await assert.rejects(call("note",{run:current,text:"错误",hints:"false"}))
  await assert.rejects(call("start",{resume:goal.id,hints:0}))
})
test("muting history refuses both native and explicit topic reads until the run ends",async()=>{
  const {run,goal}=await call("start",{history:"topic"})
  const a=await call("note",{run,text:"一条资料",hints:false})
  await call("note",{run,checkpoint:"结束回看",history:"off",hints:false})
  await assert.rejects(call("memory",{run,id:a.id}),/已关闭/)
  await assert.rejects(call("memory",{topic:goal.id,id:a.id}),/已关闭/)
  await assert.rejects(call("note",{run,text:"关联",refs:[a.id],hints:true}))
  cli([goal.id],false)
  await call("stop",{run})
  assert.equal(cli([goal.id]),a.id+"\t1\t一条资料\n")
})
test("explicit topic scope restricts ordinary references as well as typed links",async()=>{
  const a=await call("start",{history:"topic"})
  const n=await call("note",{run:a.run,text:"旧稿"})
  const b=await call("start",{history:"topic"})
  await assert.rejects(call("note",{run:b.run,text:"错误",refs:[n.id],hints:false}),/关联/)
  await assert.rejects(call("note",{run:b.run,text:"错误",research:{links:[{id:n.id,kind:"analogy"}]}}))
  assert.equal(cli([b.goal.id]),"")
  const allowed=await call("start",{resume:b.goal.id,history:"project",hints:false})
  const x=await call("note",{run:allowed.run,text:"联想",refs:[n.id],hints:false})
  assert.equal(cli([b.goal.id]),x.id+"\t1\t联想\n")
})
test("large text and many lines survive downstream backpressure",async()=>{
  const {run,goal}=await call("start",{history:"topic"})
  const a=await call("note",{run,text:"长行𝑥".repeat(32000)+"\n细节".repeat(9000),hints:false})
  const out=cli([goal.id])
  assert(out.startsWith(a.id+"\t1\t"+"长行𝑥".repeat(32000)+"\n"))
  assert(out.endsWith(a.id+"\t9001\t细节\n"))
  assert.equal(out.split("\n").length,9002)
})
test("buffering preserves notation, case, combining marks and line numbers across note boundaries",async()=>{
  const {run,goal}=await call("start",{history:"topic",hints:false})
  const marker="Co CO CO₂ Fe²⁺ Fe³⁺ cO ＣＯ 𝑥 x₂ x² a_n a^{n} x < 1 x ≤ 1 ∀ε f′(x) Aᵀ e\u0301 é ‖v‖₂"
  const bodies=["起点\t"+marker,("样本一 🦋\r\n"+marker+"\r").repeat(160),marker.repeat(300),"\n"+marker+"\n"]
  let expected=""
  for(const text of bodies){
    const n=await call("note",{run,text,hints:false})
    expected+=text.split(/\r\n?|\n/).map((line,i)=>n.id+"\t"+(i+1)+"\t"+line+"\n").join("")
  }
  assert.notEqual(expected.normalize("NFKC"),expected)
  assert.equal(cli([goal.id]),expected)
})
test("missing body, hash mismatch and a wrong topic in an intact header fail closed",async()=>{
  const a=await call("start",{question:"完整性",history:"topic"})
  const n=await call("note",{run:a.run,text:"测试原件"})
  const db=new DatabaseSync(file)
  try{
    const body=readFileSync(n.path,"utf8").replace(a.goal.id,randomUUID())
    db.prepare("UPDATE note_documents SET markdown=? WHERE id=?").run(body,n.id)
    cli([a.goal.id],false)
    db.prepare("UPDATE notes SET hash=? WHERE id=?").run(digest(body),n.id)
    cli([a.goal.id],false)
    db.prepare("DELETE FROM note_documents WHERE id=?").run(n.id)
    cli([a.goal.id],false)
  }finally{db.close()}
})

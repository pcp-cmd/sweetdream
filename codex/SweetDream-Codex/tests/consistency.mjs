// Every case lives in a disposable profile. No installed notebook or remote endpoints.
import {test,after} from "node:test"
import assert from "node:assert/strict"
import {DatabaseSync} from "node:sqlite"
import {join,dirname,resolve} from "node:path"
import {tmpdir} from "node:os"
import {mkdirSync,mkdtempSync,rmSync,readFileSync,writeFileSync,unlinkSync,existsSync} from "node:fs"
import {spawn} from "node:child_process"
import {once} from "node:events"

const root=mkdtempSync(join(tmpdir(),"sd-check-"))
after(()=>{
  assert.equal(dirname(root),resolve(tmpdir()))
  rmSync(root,{recursive:true,force:true,maxRetries:3})
})
const math=join(root,"math")
mkdirSync(math)
Object.assign(process.env,{SWEETDREAM_GLOBAL:"1",SWEETDREAM_DATA_DIR:join(root,"data"),
  SWEETDREAM_MATH_DIR:math,SWEETDREAM_GAP_DIR:join(root,"empty")})
const {file,digest}=await import("../project.ts")
const {execute}=await import("../tools.ts")
const call=(op,args={})=>execute("dream_"+op,args,new AbortController().signal)
const open=()=>call("start",{history:"topic",hints:false})
const sql=(query,...values)=>{
  const db=new DatabaseSync(file)
  try{return db.prepare(query).all(...values)}finally{db.close()}
}
const cite=(run,path,quote)=>call("verify",{run,scope:"math",path,quote})

test("ill-formed Unicode rolls back a checkpoint and a well-formed astral pair survives",async()=>{
  const {goal,run}=await open()
  await assert.rejects(call("note",{run,text:"invalid \uD800",checkpoint:"not committed"}))
  assert.equal((await call("status",{id:goal.id})).checkpoint,null)
  const text="🎯".repeat(96)
  const n=await call("note",{run,text,cue:text})
  assert.equal((await call("memory",{run,id:n.id})).text,text)
})
test("a corrupt source byte cannot become a successful replacement-character quotation",async()=>{
  const {run}=await open()
  writeFileSync(join(math,"invalid.md"),Buffer.from([65,255,66]))
  await assert.rejects(cite(run,"invalid.md","A\uFFFDB"))
})
test("mixed newlines and a trailing newline give an inclusive line span",async()=>{
  const {run}=await open()
  writeFileSync(join(math,"lines.md"),"\uFEFFa\r\nb\rc\nb\rc\n")
  const x=await cite(run,"lines.md","b\r\nc\n")
  assert.deepEqual([x.first,x.last,x.repeated],[2,3,true])
  assert.deepEqual(await cite(run,"lines.md","b\nc\n"),x)
})
test("one file, two versions and repeated references retain order, then observe removal",async()=>{
  const {run}=await open(),path="versions.md",p=join(math,path)
  writeFileSync(p,"同一行\n旧")
  const a=await cite(run,path,"同一行")
  writeFileSync(p,"同一行\n新")
  const b=await cite(run,path,"同一行")
  const ids=[b.id,a.id,b.id]
  const {id}=await call("note",{run,text:"source order",sources:ids})
  const first=await call("memory",{run,id})
  assert.deepEqual(first.sources.map(x=>x.id),ids)
  assert.deepEqual(first.sources.map(x=>x.version),["unchanged","changed","unchanged"])
  unlinkSync(p)
  assert((await call("memory",{run,id})).sources.every(x=>x.version==="unavailable"))
})
test("a conflicting old receipt cannot be accepted by INSERT OR IGNORE",async()=>{
  const {run}=await open(),path="receipt.md"
  writeFileSync(join(math,path),"receipt")
  const x=await cite(run,path,"receipt")
  sql("UPDATE sources SET last=9 WHERE id=?",x.id)
  try{await assert.rejects(cite(run,path,"receipt"))}
  finally{sql("UPDATE sources SET last=1 WHERE id=?",x.id)}
})
test("refuse a mismatched topic even if the digest has been recomputed",async()=>{
  const {run,goal}=await open(),n=await call("note",{run,text:"wrong topic"})
  const good=readFileSync(n.path,"utf8")
  function replace(body){
    sql("UPDATE note_documents SET markdown=? WHERE id=?",body,n.id)
    sql("UPDATE notes SET hash=? WHERE id=?",digest(body),n.id)
  }
  replace(good.replace(goal.id,"another-topic"))
  try{
    await assert.rejects(call("memory",{run,id:n.id}))
    await assert.rejects(call("memory",{run,view:"index",query:"wrong"}))
  }finally{replace(good)}
})
test("a changed reference list cannot be returned as part of verified prose",async()=>{
  const {run}=await open(),a=await call("note",{run,text:"citation"})
  const b=await call("note",{run,text:"main",refs:[a.id]})
  sql("UPDATE notes SET refs='[]' WHERE id=?",b.id)
  try{await assert.rejects(call("memory",{run,id:b.id}))}
  finally{sql("UPDATE notes SET refs=? WHERE id=?",JSON.stringify([a.id]),b.id)}
})
test("a checkpoint clock outside safe arithmetic cannot replace the previous checkpoint",async()=>{
  const {run,goal}=await open()
  await call("note",{run,checkpoint:"retained"})
  const {at}=sql("SELECT at FROM sync_clock WHERE topic=?",goal.id)[0]
  sql("UPDATE sync_clock SET at=? WHERE topic=?",Number.MAX_SAFE_INTEGER,goal.id)
  try{
    await assert.rejects(call("note",{run,checkpoint:"overflow"}))
    assert.equal((await call("status",{id:goal.id})).checkpoint,"retained")
    assert.equal(sql("SELECT 1 FROM previous_checkpoints WHERE topic=?",goal.id).length,0)
  }finally{sql("UPDATE sync_clock SET at=? WHERE topic=?",at,goal.id)}
})
test("status does not publish pending copies, subsequent memory reads recover them",async()=>{
  const {run,goal}=await open(),n=await call("note",{run,text:"committed"})
  unlinkSync(n.path)
  sql("UPDATE note_documents SET pending=1 WHERE id=?",n.id)
  assert.equal((await call("status",{id:goal.id})).lastNote,n.id)
  assert(!existsSync(n.path))
  assert.equal((await call("memory",{run,id:n.id})).text,"committed")
  assert(existsSync(n.path))
})
test("an old writer's final save is reconciled before recall",async()=>{
  const {run,goal}=await open(),n=await call("note",{run,text:"last legacy save"})
  sql("DELETE FROM note_documents WHERE id=?",n.id)
  sql("DELETE FROM sync_clock WHERE topic=?",goal.id)
  assert.equal((await call("memory",{run,id:n.id})).text,"last legacy save")
  assert.equal(sql("SELECT at FROM sync_clock WHERE topic=?",goal.id)[0].at,0)
})
test("identical timestamps preserve rowid order through an index page boundary",async t=>{
  const {goal,run}=await open(),ids=[]
  const stamp=Date.now()
  t.mock.method(Date,"now",()=>stamp)
  for(let i=0;i<22;i++)ids.push((await call("note",{run,hints:false,text:"row "+i})).id)
  const first=await call("memory",{run,view:"index"})
  const last=await call("memory",{run,view:"index",cursor:first.next})
  assert.equal(last.next,null)
  assert.equal((await call("status",{id:goal.id})).lastNote,ids.at(-1))
  assert.deepEqual([...first.items,...last.items].map(x=>x.id),ids.reverse())
})
test("readers see a consistent committed snapshot while another client holds a writer reservation",async()=>{
  const {run,goal}=await open()
  const n=await call("note",{run,text:"body",checkpoint:"stable"})
  const code=[
    'const {DatabaseSync}=require("node:sqlite")',
    'const db=new DatabaseSync(process.argv[1])',
    'db.exec("BEGIN IMMEDIATE")',
    'db.prepare("UPDATE topics SET checkpoint=? WHERE id=?").run("later",process.argv[2])',
    'process.stdout.write("ready")',
    'function finish(){db.exec("COMMIT");db.close();process.exit(0)}',
    'process.stdin.once("data",finish)',
    'setTimeout(finish,3500)'
  ].join(";\n")
  const child=spawn(process.execPath,["-e",code,file,goal.id],{windowsHide:true,stdio:["pipe","pipe","ignore"]})
  const done=once(child,"close")
  try{
    await once(child.stdout,"data",{signal:AbortSignal.timeout(5000)})
    const status=await call("status",{id:goal.id})
    const note=await call("memory",{run,id:n.id})
    assert.equal(status.checkpoint,"stable")
    assert.equal(note.text,"body")
    assert.equal(child.exitCode,null)
  }finally{
    if(child.exitCode==null)child.stdin.end("return")
    await done
  }
  assert.equal((await call("status",{id:goal.id})).checkpoint,"later")
})
test("an integrity audit rejects fractional source lines even when a receipt is unattached",async()=>{
  const {inspect}=await import("../storage.mjs")
  const {run}=await open()
  writeFileSync(join(math,"integer.md"),"line")
  const x=await cite(run,"integer.md","line")
  const before=inspect().contentHash
  sql("UPDATE sources SET last=1.5 WHERE id=?",x.id)
  try{assert.throws(()=>inspect(),/来源/)}
  finally{sql("UPDATE sources SET last=1 WHERE id=?",x.id)}
  assert.equal(inspect().contentHash,before)
})

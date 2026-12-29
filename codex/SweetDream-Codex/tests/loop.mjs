import {after,test} from "node:test"
import assert from "node:assert/strict"
import {join,dirname,resolve} from "node:path"
import {tmpdir} from "node:os"
import {mkdtempSync,rmSync,mkdirSync,readFileSync,writeFileSync,existsSync,linkSync,readdirSync} from "node:fs"
import {DatabaseSync} from "node:sqlite"
import {spawn} from "node:child_process"
import {once} from "node:events"
import {createInterface} from "node:readline"

const root=mkdtempSync(join(tmpdir(),"sd-records-"))
after(()=>{
  assert.equal(dirname(root),resolve(tmpdir()))
  rmSync(root,{recursive:true,force:true,maxRetries:4})
})
const data=join(root,"local")
Object.assign(process.env,{SWEETDREAM_DATA_DIR:data,SWEETDREAM_MATH_DIR:join(root,"math"),SWEETDREAM_GAP_DIR:join(root,"gap")})
const {memories,legacy,dirs,digest}=await import("../project.ts")
const {execute,tools}=await import("../tools.ts")
const call=(name,args={})=>execute("dream_"+name,args,new AbortController().signal)
const neutral=row=>assert.deepEqual(Object.keys(row).sort(),["checkpoint","id","lastNote","notes","question","updated"])

test("research tools plus sync, no bootstrapping on inspection or invalid inputs",async()=>{
  assert.deepEqual(tools.map(t=>t.name),["dream_status","dream_manuscript","dream_sync","dream_start","dream_stop","dream_note","dream_memory","dream_verify"])
  assert.deepEqual(Object.keys(tools.find(t=>t.name==="dream_start").inputSchema.properties).sort(),["hints","history","lens","question","resume"])
  const views=tools.filter(t=>t.inputSchema.properties.lens)
  assert.deepEqual(views.map(t=>t.name),["dream_start","dream_note","dream_memory"])
  for(const t of views){
    assert.deepEqual(t.inputSchema.properties.lens.enum,["math","general"])
    assert(!t.inputSchema.required.includes("lens"))
  }
  assert.deepEqual((await call("status")).studies,[])
  await assert.rejects(call("continue",{run:"invalid"}))
  await assert.rejects(call("start",{ticket:"old"}))
  await assert.rejects(call("start",{question:"新题",resume:"旧题"}))
  assert(!existsSync(data))
})

test("open exploration needs no plans, notes or explicit finish; only durable fields are reported",async()=>{
  const {goal}=await call("start")
  neutral(goal)
  assert.equal(goal.question,null)
  assert.equal(goal.notes,0)
  assert.equal(goal.checkpoint,null)
  assert.deepEqual(readdirSync(memories),[])
  assert.deepEqual(readdirSync(data),["notebooks"])
  const db=new DatabaseSync(join(dirname(memories),"state.sqlite"),{readOnly:true})
  try{
    assert.deepEqual(db.prepare("select name from sqlite_schema where type='table' order by name").all().map(r=>r.name),
      ["description_history","descriptions","history_source","note_documents","notes","previous_checkpoints","sources","sync_clock","topics"])
    assert.deepEqual(db.prepare("pragma table_info(topics)").all().map(r=>r.name),["id","question","checkpoint","updated","run"])
  } finally {db.close()}
  for(const row of (await call("status")).studies) neutral(row)
})

test("a standalone checkpoint survives a later writer, and creates no note",async()=>{
  const question="原题\n∀x ∃y 与 ∃y ∀x"
  const first=await call("start",{question})
  const checkpoint="先看量词的顺序"
  const state=await call("note",{run:first.run,checkpoint})
  assert.equal(state.notes,0)
  assert.equal(state.checkpoint,checkpoint)
  const second=await call("start",{resume:first.goal.id})
  assert.equal(second.goal.checkpoint,checkpoint)
  assert.equal(second.goal.question,question)
  assert.notEqual(second.run,first.run)
  await assert.rejects(call("note",{run:first.run,text:"过时的写入"}))
  await assert.rejects(call("stop",{run:first.run,checkpoint:"不能覆盖"}))
  await assert.rejects(call("note",{run:second.run}))
  await assert.rejects(call("note",{run:second.run,checkpoint:"旧关联",refs:["ignored"]}))
  const done=await call("stop",{run:second.run})
  assert.equal(done.checkpoint,checkpoint)
  await assert.rejects(call("note",{run:second.run,text:"已收回"}))
  assert.equal((await call("memory",{topic:first.goal.id})).goal.question,question)
})

test("a killed MCP process leaves only the saved checkpoint; resuming revokes earlier writes",async()=>{
  const isolated=join(root,"restart")
  async function session(work,interrupt=false) {
    const child=spawn(process.execPath,["--experimental-strip-types","--disable-warning=ExperimentalWarning",
      resolve(import.meta.dirname,"../main.ts")],{windowsHide:true,env:{...process.env,SWEETDREAM_DATA_DIR:isolated}})
    const closed=once(child,"close")
    const timer=setTimeout(()=>child.kill("SIGKILL"),10000)
    const reader=createInterface({input:child.stdout})[Symbol.asyncIterator]()
    let id=0
    const ask=async(method,params)=>{
      child.stdin.write(JSON.stringify({jsonrpc:"2.0",method,params,id:++id})+"\n")
      const reply=JSON.parse((await reader.next()).value)
      assert.equal(reply.id,id)
      assert(!reply.error)
      return reply.result
    }
    const invoke=async(name,args={},failed=false)=>{
      const result=await ask("tools/call",{name:"dream_"+name,arguments:args})
      assert.equal(result.isError,failed)
      return JSON.parse(result.content[0].text)
    }
    try {
      await ask("initialize",{protocolVersion:"2025-06-18"})
      child.stdin.write(JSON.stringify({jsonrpc:"2.0",method:"notifications/initialized"})+"\n")
      assert.deepEqual((await ask("tools/list",{})).tools.map(t=>t.name),tools.map(t=>t.name))
      return await work(invoke)
    } finally {
      if(interrupt) child.kill("SIGKILL")
      else child.stdin.end()
      const [code]=await closed
      clearTimeout(timer)
      if(!interrupt) assert.equal(code,0)
    }
  }
  const first=await session(async invoke=>{
    const a=await invoke("start")
    await invoke("note",{run:a.run,checkpoint:"只存到这里"})
    return a
  },true)
  await session(async invoke=>{
    const saved=await invoke("status",{id:first.goal.id})
    neutral(saved)
    assert.equal(saved.checkpoint,"只存到这里")
    assert.equal(saved.notes,0)
    const next=await invoke("start",{resume:saved.id})
    assert.equal(next.goal.checkpoint,saved.checkpoint)
    await invoke("note",{run:first.run,text:"旧会话"},true)
    assert.equal((await invoke("stop",{run:next.run})).notes,0)
  })
  assert.deepEqual(readdirSync(isolated),["notebooks"])
})

test("notes and checkpoints can be saved together or separately; unsuccessful writes roll back",async()=>{
  const {run,goal}=await call("start")
  const text="想法未定。\n\n"+"没有结论。".repeat(10000)
  const saved=await call("note",{run,text,checkpoint:"第一步"})
  assert.ok(readFileSync(saved.path,"utf8").endsWith(text))
  await assert.rejects(call("note",{run,text:"无效来源",sources:["missing"],checkpoint:"不保留"}))
  assert.equal((await call("memory",{run})).goal.checkpoint,"第一步")
  assert.equal((await call("memory",{topic:goal.id,id:saved.id})).text,text)
  await assert.rejects(call("memory",{topic:goal.id,run}))
  await assert.rejects(call("stop",{id:goal.id,run}))
  const end=await call("stop",{id:goal.id,checkpoint:"下次重读"})
  assert.equal(end.notes,1)
  assert.equal(end.lastNote,saved.id)
  assert.equal(end.checkpoint,"下次重读")
  assert.equal((await call("memory",{topic:goal.id,id:saved.id})).text,text)
})

test("cross-topic links, exact quotes, changed sources and hand edits remain visible",async()=>{
  mkdirSync(dirs.math,{recursive:true})
  const file=join(dirs.math,"甲.md")
  writeFileSync(file,"一\r\n二\r\n三\r\n")
  const {run}=await call("start")
  const params={run,path:"甲.md",scope:"math",quote:"二\n三"}
  const source=await call("verify",params)
  assert.deepEqual([source.first,source.last],[2,3])
  await assert.rejects(call("verify",{...params,quote:"不存在"}))
  const a=await call("note",{run,text:"一个可能的联系",sources:[source.id]})
  const read=()=>call("memory",{run,id:a.id})
  assert.equal((await read()).sources[0].version,"unchanged")
  writeFileSync(file,"已改")
  assert.equal((await read()).sources[0].version,"changed")
  writeFileSync(a.path,"用户另写")
  assert.ok((await read()).edited)
  const b=await call("start")
  const revision=await call("note",{run:b.run,text:"似乎不成立",refs:[a.id]})
  assert.deepEqual((await call("memory",{run:b.run,id:revision.id})).refs,[a.id])
  assert.equal(readFileSync(a.path,"utf8"),"用户另写")
})

test("reject link traversal, credentials, malformed arguments and corrupt checkpoints",async()=>{
  const {run}=await call("start")
  mkdirSync(dirs.math,{recursive:true})
  writeFileSync(join(dirs.math,"源.md"),"已改")
  linkSync(join(dirs.math,"源.md"),join(dirs.math,"link.md"))
  for(const path of ["../math/甲.md","C:\\x.md","link.md","a:foo.md","甲.md.txt"])
    await assert.rejects(call("verify",{run,scope:"math",path,quote:"已改"}))
  await assert.rejects(call("note",{run,text:"api_key=123"}))
  await assert.rejects(call("note",{run,text:"x",refs:["../../a"]}))
  await assert.rejects(call("note",{run,text:"a",next:"b"}))
  await assert.rejects(call("stop",{run,checkpoint:"token=private-credential"}))
  assert.equal((await call("memory",{run})).goal.notes,0)
})

test("archived topics stay readable and resumable without rewriting the archive",async()=>{
  mkdirSync(dirname(legacy),{recursive:true})
  const db=new DatabaseSync(legacy)
  db.exec("CREATE TABLE studies(id,question,updated,lastNote,steps,next,reason); INSERT INTO studies VALUES('12345678-abc','旧题',1,'n1',1,'旧断点','旧判断');"+
    "CREATE TABLE sd_versions(id,subject,kind,status,seq); INSERT INTO sd_versions VALUES('n1','旧想法','guess','superseded',1);"+
    "CREATE TABLE sd_observation(id,task); INSERT INTO sd_observation VALUES('e1','12345678-abc'); CREATE TABLE sd_link(note,ref); INSERT INTO sd_link VALUES('n1','e1')")
  db.close()
  const before=digest(readFileSync(legacy))
  const unrelated=await call("start")
  await assert.rejects(call("memory",{topic:unrelated.goal.id,id:"n1"}))
  await assert.rejects(call("memory",{run:unrelated.run,id:"n1"}))
  const limited=await call("start",{question:"Topic A",history:"guide"})
  await assert.rejects(call("memory",{run:limited.run,id:"n1"}))
  await assert.rejects(call("note",{run:limited.run,text:"旧库跨题",refs:["n1"]}))
  assert.equal((await call("memory",{topic:"12345678-abc"})).legacyNotes.length,1)
  assert.equal((await call("status",{id:"12345678-abc"})).legacy,1)
  const {run,goal}=await call("start",{resume:"12345678-abc"})
  assert.equal(goal.checkpoint,"旧断点")
  assert.equal((await call("memory",{run})).legacyNotes.length,1)
  assert.equal((await call("memory",{run,id:"n1"})).status,"superseded")
  await call("note",{run,text:"重新考虑",refs:["n1"]})
  const own=await call("start",{resume:goal.id,history:"guide"})
  assert.equal((await call("memory",{run:own.run,id:"n1"})).status,"superseded")
  await call("note",{run:own.run,text:"只联本题",refs:["n1"]})
  assert.equal((await call("status",{id:goal.id})).legacyNotes,1)
  assert.equal((await call("sync")).local.legacyRefs,2)
  assert.equal(digest(readFileSync(legacy)),before)
})

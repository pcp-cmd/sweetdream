import {test,after} from "node:test"
import assert from "node:assert/strict"
import {join,dirname,resolve} from "node:path"
import {tmpdir} from "node:os"
import {DatabaseSync} from "node:sqlite"
import {spawn,spawnSync} from "node:child_process"
import {once} from "node:events"
import {mkdtempSync,rmSync,existsSync,readFileSync,writeFileSync,unlinkSync,mkdirSync,readdirSync,copyFileSync} from "node:fs"
const base=mkdtempSync(join(tmpdir(),"sd-本机-"))
after(()=>{
  assert.equal(dirname(base),tmpdir())
  rmSync(base,{recursive:true,force:true,maxRetries:4})
})
const cwd=resolve(import.meta.dirname,"..")
const flags=["--experimental-strip-types","--disable-warning=ExperimentalWarning"]
process.env.SWEETDREAM_DATA_DIR=join(base,"local")
process.env.SWEETDREAM_GLOBAL="1"
process.env.SWEETDREAM_GAP_DIR=join(base,"gap")
const {execute}=await import("../tools.ts")
const {file,memories,digest,transaction,home}=await import("../project.ts")
const {inspect,backupTo,restoreFrom}=await import("../storage.mjs")
const call=(name,args={})=>execute("dream_"+name,args,new AbortController().signal)
const env=()=>({...process.env,PYTHONDONTWRITEBYTECODE:"1"})
function cli(name,input,dir=process.env.SWEETDREAM_DATA_DIR){
  const r=spawnSync(process.execPath,[...flags,"main.ts","dream_"+name],{cwd,input:JSON.stringify(input),
    env:{...env(),SWEETDREAM_DATA_DIR:dir},windowsHide:true,encoding:"utf8",timeout:30000})
  assert.equal(r.status,0,r.stderr||r.stdout)
  return JSON.parse(r.stdout)
}
function runCode(code,params={}){
  return spawn(process.execPath,[...flags,"--input-type=module","-e",code],
    {cwd,stdio:["ignore","pipe","pipe"],env:{...env(),...params},windowsHide:true,timeout:90000})
}
const imports=`
  import {execute} from "./tools.ts"
  import {DatabaseSync} from "node:sqlite"
  import {markCheckpoint} from "./library.mjs"
  import {configure,file} from "./project.ts"
  import {save} from "./notes.ts"
  const call=(name,args)=>execute("dream_"+name,args,new AbortController().signal)
`
async function done(child){
  let detail=""
  child.stderr.on("data",chunk=>detail+=chunk)
  const [code]=await once(child,"close")
  assert.equal(code,0,detail)
}
test("0.11 migration rejects modified files transactionally and recovers exact Unicode text",async()=>{
  const first=await call("start",{question:"本地研究"})
  const text="# 甲\r\n正文 🎓\n\n第二段。"
  const saved=await call("note",{run:first.run,text,cue:"甲与乙的取值不同。",checkpoint:"保留"})
  const data=readFileSync(saved.path)
  const old=new DatabaseSync(file)
  try{
    old.exec("DROP TABLE note_documents;DROP TABLE description_history;DROP TABLE history_source;PRAGMA user_version=0")
  }finally{old.close()}
  writeFileSync(saved.path,"手工修改")
  assert.throws(()=>transaction(true,()=>{}),/指纹/)
  const check=new DatabaseSync(file,{readOnly:true})
  try{
    assert.equal(check.prepare("PRAGMA user_version").get().user_version,0)
    assert.equal(check.prepare("SELECT 1 FROM sqlite_schema WHERE name='note_documents'").get(),undefined)
  }finally{check.close()}
  assert.equal(readFileSync(saved.path,"utf8"),"手工修改")
  unlinkSync(saved.path)
  assert.throws(()=>transaction(true,()=>{}),/缺少/)
  writeFileSync(saved.path,data)
  assert.equal((await call("memory",{run:first.run,id:saved.id})).text,text)
  const before=inspect()
  assert.equal(before.local.notes,1)
  unlinkSync(saved.path)
  assert.equal(inspect().mirrors.missing,1)
  const read=cli("memory",{topic:first.goal.id,id:saved.id})
  assert.equal(read.text,text)
  assert.equal(read.mirrorMissing,true)
  const renewed=cli("start",{resume:first.goal.id})
  assert.equal(renewed.goal.checkpoint,"保留")
  assert.notEqual(renewed.run,first.run)
  await assert.rejects(call("note",{run:first.run,text:"旧写入"}))
  writeFileSync(saved.path,data)
  assert.equal(inspect().local.notes,before.local.notes)
  cli("stop",{run:renewed.run})
})

test("forced exit before and after SQLite commit leaves either the whole save or none",async()=>{
  const {goal,run}=await call("start",{question:"异常退出"})
  await call("note",{run,checkpoint:"before"})
  const before=inspect()
  const killAt=async commit=>{
    const child=runCode(imports+`
      const db=new DatabaseSync(file)
      configure(db)
      db.exec("PRAGMA cache_size=6;BEGIN IMMEDIATE")
      const id=process.env.TOPIC,at=markCheckpoint(db,id)
      db.prepare("UPDATE topics SET checkpoint=?,updated=? WHERE id=?").run("after",at,id)
      const n=save(db,id,"内容".repeat(40000))
      if(process.env.COMMIT==="1")db.exec("COMMIT")
      process.stdout.write(n.id+"\\n",()=>Atomics.wait(new Int32Array(new SharedArrayBuffer(4)),0,0,30000))
    `,{TOPIC:goal.id,COMMIT:commit?"1":"0"})
    const [out]=await once(child.stdout,"data",{signal:AbortSignal.timeout(15000)})
    const id=out.toString().trim()
    const stopped=once(child,"close")
    assert(child.kill("SIGKILL"))
    const [code,signal]=await stopped
    assert(code!==0||signal)
    assert.match(id,/^m-[a-f0-9-]{36}$/)
    assert.equal(existsSync(join(memories,id+".md")),false)
    return id
  }
  const dropped=await killAt(false)
  assert.deepEqual(inspect(),before)
  assert.equal(cli("status",{id:goal.id}).checkpoint,"before")
  await assert.rejects(call("memory",{run,id:dropped}))
  assert.deepEqual(inspect(),before)
  const kept=await killAt(true)
  assert.equal(inspect().mirrors.pending,1)
  const restart=cli("start",{resume:goal.id})
  assert.equal(restart.goal.lastNote,kept)
  assert.equal(restart.goal.notes,1)
  assert.equal(restart.goal.checkpoint,"after")
  const body=cli("memory",{run:restart.run,id:kept})
  assert.equal(body.text,"内容".repeat(40000))
  assert.equal(body.edited,false)
  assert(!body.mirrorMissing)
  assert.deepEqual(inspect().mirrors,{missing:0,edited:0,pending:0})
  const old=cli("memory",{run:restart.run,view:"checkpoints"})
  assert.deepEqual(old.checkpoints.map(x=>x.body),["before"])
  await assert.rejects(call("note",{run,checkpoint:"stale"}))
  cli("stop",{run:restart.run})
})
test("eight independent clients share one run, with 64 atomic saves and an online backup",async()=>{
  const {goal,run}=await call("start",{question:"八个进程"})
  const initial=await call("note",{run,text:"共同依据",checkpoint:"root"})
  const before=inspect()
  const workers=Array.from({length:8},(_,i)=>runCode(imports+`
    for(let j=0;j<8;j++){
      const value="entry-"+process.env.WORKER+"-"+j
      await call("note",{run:process.env.TEST_RUN,text:value,checkpoint:value,refs:[process.env.ROOT_ID]})
      if(j===0)process.stdout.write("saved\\n")
    }
  `,{WORKER:String(i),TEST_RUN:run,ROOT_ID:initial.id}))
  const first=Promise.race(workers.map(p=>once(p.stdout,"data",{signal:AbortSignal.timeout(30000)})))
  const finished=Promise.all(workers.map(done))
  await first
  const backup=join(base,"live.sqlite")
  const [copy]=await Promise.all([backupTo(backup),finished])
  assert(copy.local.notes>before.local.notes&&copy.local.notes<=before.local.notes+64)
  assert.equal(copy.local.notes-before.local.notes,copy.local.previous-before.local.previous)
  assert.equal(inspect(backup,null).contentHash,copy.contentHash)
  const after=inspect()
  assert.equal(after.local.notes-before.local.notes,64)
  assert.equal(after.local.refs-before.local.refs,64)
  assert.equal(after.local.previous-before.local.previous,64)
  assert.deepEqual(after.mirrors,{missing:0,edited:0,pending:0})
  assert.equal(readdirSync(memories).length,after.local.notes)
  const list=await call("memory",{run,view:"checkpoints"})
  const values=new Set([...list.checkpoints.map(x=>x.body),list.goal.checkpoint])
  assert.equal(values.size,65)
  assert(values.has("root"))
  for(let i=0;i<8;i++)for(let j=0;j<8;j++)assert(values.has("entry-"+i+"-"+j))
  const last=await call("memory",{run,id:list.goal.lastNote})
  assert.equal(last.text,list.goal.checkpoint)
  assert.deepEqual(last.refs,[initial.id])
  const copyDb=new DatabaseSync(backup,{readOnly:true})
  try{assert.equal(copyDb.prepare("SELECT count(*) AS n FROM topics WHERE run IS NOT NULL").get().n,0)}
  finally{copyDb.close()}
  assert(!readFileSync(file).includes(Buffer.from(run)))
  assert(!readFileSync(backup).includes(Buffer.from(run)))
  await call("stop",{run})
})
test("portable SQLite backup recreates mirrors, never overwrites a live notebook and rejects corruption",async()=>{
  const {goal,run}=await call("start",{question:"恢复"})
  const n=await call("note",{run,text:"恢复后仍需可读",checkpoint:"旧的断点"})
  await call("note",{run,checkpoint:"恢复位置"})
  writeFileSync(n.path,"手改副本")
  const target=join(base,"copied.sqlite")
  const info=await backupTo(target)
  assert.equal(info.contentHash,inspect().contentHash)
  await assert.rejects(backupTo(target),/已存在/)
  await assert.rejects(restoreFrom(target,home),/新目录/)
  const fresh=join(base,"fresh"),to=join(fresh,"notebooks","shared-v1")
  mkdirSync(dirname(to),{recursive:true})
  const restored=await restoreFrom(target,to)
  assert.equal(restored.contentHash,info.contentHash)
  const copy=inspect(join(to,"state.sqlite"),join(to,"memories"))
  assert.equal(copy.contentHash,info.contentHash)
  assert.deepEqual(copy.mirrors,{missing:0,edited:0,pending:0})
  const result=cli("start",{resume:goal.id},fresh)
  assert.equal(result.goal.checkpoint,"恢复位置")
  assert.equal(cli("memory",{run:result.run,id:n.id},fresh).text,"恢复后仍需可读")
  assert.equal(cli("memory",{run:result.run,view:"checkpoints"},fresh).checkpoints[0].body,"旧的断点")
  assert.equal(readFileSync(n.path,"utf8"),"手改副本")
  const bad=join(base,"bad.sqlite"),blocked=join(fresh,"invalid")
  copyFileSync(target,bad)
  copyFileSync(target+".sha256",bad+".sha256")
  const b=readFileSync(bad)
  b[100]^=4
  writeFileSync(bad,b)
  await assert.rejects(restoreFrom(bad,blocked),/指纹/)
  assert(!existsSync(blocked))
  copyFileSync(target,bad)
  const db=new DatabaseSync(bad)
  try{db.prepare("UPDATE note_documents SET markdown='bad' WHERE id=?").run(n.id)}
  finally{db.close()}
  writeFileSync(bad+".sha256",digest(readFileSync(bad)))
  await assert.rejects(restoreFrom(bad,blocked),/指纹/)
  assert(!existsSync(blocked))
  assert.equal(inspect().contentHash,info.contentHash)
  await call("stop",{run})
})

test("native research, recovery and local checking never load cloud code or launch a bridge",async()=>{
  const child=runCode(`
    import {registerHooks,syncBuiltinESMExports} from "node:module"
    import net from "node:net"
    import cp from "node:child_process"
    import assert from "node:assert/strict"
    const contacts=[]
    const deny=(key)=>()=>{contacts.push(key);throw Error(key)}
    globalThis.fetch=deny("fetch")
    net.Socket.prototype.connect=deny("socket")
    for(const key of ["spawn","spawnSync","execFile","execFileSync","fork"])cp[key]=deny(key)
    syncBuiltinESMExports()
    registerHooks({resolve(specifier,context,next){
      if(["./connector.mjs","./sync.mjs"].includes(specifier))deny(specifier)()
      return next(specifier,context)
    }})
    const {execute}=await import("./tools.ts")
    const call=(name,args={})=>execute("dream_"+name,args,new AbortController().signal)
    const {run,goal}=await call("start",{question:"不需要联网"})
    const n=await call("note",{run,text:"本机",checkpoint:"保存"})
    await call("stop",{run,checkpoint:"结束"})
    const r=await call("start",{resume:goal.id})
    assert.equal(r.goal.checkpoint,"结束")
    assert.equal((await call("memory",{run:r.run,id:n.id})).text,"本机")
    assert.equal((await call("memory",{run:r.run,view:"checkpoints"})).checkpoints[0].body,"保存")
    assert.equal((await call("status",{id:goal.id})).notes,1)
    for(const mode of ["check","push","both"])assert((await call("sync",{mode})).localOnly)
    await call("stop",{run:r.run})
    assert.deepEqual(contacts,[])
  `,{SWEETDREAM_DATA_DIR:join(base,"offline")})
  await done(child)
})

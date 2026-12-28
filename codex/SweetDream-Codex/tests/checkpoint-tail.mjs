import {after,test} from "node:test"
import assert from "node:assert/strict"
import {randomUUID} from "node:crypto"
import {mkdtempSync,realpathSync,rmSync,writeFileSync} from "node:fs"
import {tmpdir} from "node:os"
import {basename,dirname,join} from "node:path"

const parent=realpathSync(tmpdir()),root=mkdtempSync(join(parent,"sd-tail-"))
after(()=>{
  const path=realpathSync(root)
  assert.equal(dirname(path),parent)
  assert.match(basename(path),/^sd-tail-\w+$/)
  rmSync(path,{recursive:true,maxRetries:4})
})
Object.assign(process.env,{SWEETDREAM_DATA_DIR:root,SWEETDREAM_MATH_DIR:join(root,"math"),
  SWEETDREAM_GAP_DIR:join(root,"gap"),SWEETDREAM_GLOBAL:"0",SWEETDREAM_HISTORY_PROJECTS:"[]"})
const {execute}=await import("../tools.ts")
const {transaction}=await import("../project.ts")
const {documentRow,receive,selectNotes}=await import("../library.mjs")
const call=(name,args={})=>execute("dream_"+name,args,new AbortController().signal)
const metadata=id=>transaction(false,db=>documentRow(db,db.prepare("SELECT * FROM notes WHERE id=?").get(id)).meta)
const review=run=>call("memory",{run,view:"research"})
const unmarked=item=>assert(!Object.hasOwn(item,"afterCheckpoint"))

test("only later local prose records the checkpoint revision, even within one millisecond",async t=>{
  const time=Date.now()
  t.mock.method(Date,"now",()=>time)
  const {run,goal}=await call("start")
  const first=await call("note",{run,text:"原始记录"})
  unmarked(metadata(first.id))
  await call("note",{run,checkpoint:"第一次"})
  const paired=await call("note",{run,checkpoint:"第二次",text:"与断点一起保存"})
  unmarked(metadata(paired.id))
  unmarked(await review(run))
  const text="本地补记"
  const last=await call("note",{run,text,hints:false})
  const revision=transaction(false,db=>db.prepare("SELECT at FROM sync_clock WHERE topic=?").get(goal.id).at)
  assert(revision>time)
  assert.equal(metadata(last.id).afterCheckpoint,revision)
  assert.deepEqual(last.cues,[])
  assert(!last.review)
  unmarked(last)
  const raw=await call("memory",{run,id:last.id})
  assert.equal(raw.text,text)
  unmarked(raw)
  const [wire]=selectNotes([last.id.slice(2)])
  assert.equal(wire.body,text)
  unmarked(wire)
})

test("resume and explicit review show the latest note ID without changing the goal or a temporary focus",async()=>{
  const {run,goal}=await call("start")
  await call("note",{run,text:"待核问题",checkpoint:"先测一次",research:{nextTest:"核对温度"}})
  const last=await call("note",{run,text:"记录耗时",research:{minutes:2},hints:false})
  const quiet=await call("start",{resume:goal.id,hints:false})
  assert.deepEqual(quiet.cues,[])
  assert(!quiet.review)
  unmarked(quiet)
  assert.equal((await review(quiet.run)).afterCheckpoint,last.id)
  unmarked(await call("memory",{run:quiet.run,view:"research",focus:{needs:["新条件"]}}))
  const resumed=await call("start",{resume:goal.id})
  assert.equal(resumed.afterCheckpoint,last.id)
  assert.equal(resumed.goal.checkpoint,"先测一次")
  assert.equal(resumed.goal.lastNote,last.id)
  unmarked(resumed.goal)
  await call("note",{run:resumed.run,checkpoint:"先测一次"})
  unmarked(await review(resumed.run))
  unmarked(await call("start",{resume:goal.id}))
})

test("a changed last mirror cannot substitute an earlier valid tail",async()=>{
  const {run,goal}=await call("start")
  await call("note",{run,checkpoint:"检查温度"})
  await call("note",{run,text:"第一次补记"})
  const last=await call("note",{run,text:"第二次补记"})
  assert.equal((await review(run)).afterCheckpoint,last.id)
  writeFileSync(last.path,"副本已改")
  unmarked(await review(run))
  unmarked(await call("start",{resume:goal.id}))
})

test("muting history suppresses the marker on the muting write and subsequent writes",async()=>{
  const {run,goal}=await call("start")
  await call("note",{run,checkpoint:"原断点"})
  const muted=await call("note",{run,text:"关闭回看",history:"off"})
  const last=await call("note",{run,text:"仍不回看"})
  for(const note of [muted,last]){
    unmarked(note)
    unmarked(metadata(note.id))
  }
  await assert.rejects(review(run),/已关闭/)
  await call("stop",{run})
  unmarked(await call("start",{resume:goal.id}))
})

test("an imported note with a later creation date supplies no local checkpoint evidence",async()=>{
  const study=randomUUID(),id=randomUUID(),created=Date.now()
  receive({studies:[{id:study,updated:created,checkpointAt:created-500,checkpoint:"外部断点"}],
    notes:[{id,study,created,body:"旧笔记",refs:[]}]})
  const result=await call("start",{resume:study})
  assert.equal(result.goal.lastNote,"m-"+id)
  unmarked(metadata(result.goal.lastNote))
  unmarked(result)
  unmarked(await review(result.run))
})

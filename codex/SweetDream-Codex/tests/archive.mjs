import {test,after} from "node:test"
import assert from "node:assert/strict"
import {join,dirname,resolve} from "node:path"
import {tmpdir} from "node:os"
import {mkdtempSync,rmSync,readFileSync,writeFileSync,existsSync,mkdirSync} from "node:fs"
import {spawnSync} from "node:child_process"
import {createHash} from "node:crypto"

const base=mkdtempSync(join(tmpdir(),"sd-manuscripts-"))
after(()=>{assert.equal(dirname(base),resolve(tmpdir()));rmSync(base,{recursive:true,force:true,maxRetries:4})})
const data=join(base,"data"),root=join(base,"kb"),work=join(base,"drafts")
Object.assign(process.env,{SWEETDREAM_DATA_DIR:data,SWEETDREAM_GLOBAL:"1",SWEETDREAM_GAP_DIR:root})
const {execute}=await import("../tools.ts")
const call=(name,args={})=>execute("dream_"+name,args,new AbortController().signal)
const py=(...args)=>{
  const result=spawnSync(process.platform==="win32"?"python.exe":"python3",["-B","-X","utf8",...args],{cwd:import.meta.dirname,encoding:"utf8",windowsHide:true})
  assert.equal(result.status,0,result.stdout+result.stderr)
  return result.stdout.trim()?JSON.parse(result.stdout):undefined
}
const cue="两种取法改变同一个交点。"
const draft={round:"第九批",name:"短文.md",text:"# 标题\n\n只有稿件才包含这句。\n",cue}
const bind=topic=>py("../archive.py","bind","--topic",topic,"--source","桌面原件")
const check=topic=>py("../archive.py","check","--topic",topic)
function stage(topic,name){
  const text="# 新稿\n\n"+"各取一次 "+name
  const sha256=createHash("sha256").update(text).digest("hex")
  mkdirSync(work,{recursive:true})
  writeFileSync(join(work,name),text)
  const manifest=join(work,"m.json")
  writeFileSync(manifest,JSON.stringify({round:draft.round,files:[{path:name,cue,sha256}]}))
  return py("../archive.py","stage","--topic",topic,"--directory",work,"--manifest",manifest)
}
test("snapshot, rollback, mixed scopes, integrity checks and a clean rebuild",()=>py("archive_test.py"))
test("ordinary saves stay private, completed manuscripts go to the bound KB, queues follow intentional saves",async()=>{
  const first=await call("start",{question:"测试一"})
  py("archive_test.py","fixture",data,root)
  const id=first.goal.id
  await assert.rejects(call("manuscript",{...draft,run:first.run}),/绑定/)
  bind(id)
  const {run,archive}=await call("start",{resume:id,history:"guide"})
  assert.equal(archive.queued,0)
  assert.equal(archive.source,"桌面原件")
  await assert.rejects(call("manuscript",{...draft,run:first.run}))
  const note=await call("note",{run,text:"一条不应发布为研究稿的笔记。",cue})
  assert.ok(!note.archive)
  assert.ok(!existsSync(archive.directory))
  const direct=await call("manuscript",{...draft,run})
  assert.equal(direct.added,1)
  assert.equal((await call("status",{id})).notes,1)
  const path=join(root,"原始资料","SweetDream",draft.round)
  assert.equal(readFileSync(join(path,draft.name),"utf8"),draft.text)
  assert.ok(!readFileSync(archive.directory,"utf8").includes("不应发布"))
  assert.equal((await call("manuscript",{...draft,run})).unchanged,1)
  await assert.rejects(call("manuscript",{...draft,run,text:"其他内容"}),/同名/)
  assert.equal(stage(id,"二.md").pending,true)
  const another=await call("start",{question:"另一个课题"})
  assert.ok(!(await call("stop",{run:another.run})).archive)
  assert.ok(!existsSync(join(path,"二.md")))
  const save=await call("note",{run,checkpoint:"新断点"})
  assert.equal(save.archive.added,1)
  stage(id,"三.md")
  assert.equal((await call("stop",{id})).archive.added,1)
  assert.equal(check(id).locations,3)
  await assert.rejects(call("manuscript",{...draft,run}))
})
test("history off suppresses both automatic delivery and direct writes, including stop by topic",async()=>{
  const {goal,run}=await call("start",{question:"本轮关闭",history:"off"})
  const id=goal.id
  bind(id)
  stage(id,"不归档.md")
  await assert.rejects(call("manuscript",{run,...draft}),/关闭/)
  assert.equal((await call("stop",{id})).archive,undefined)
  const reopened=await call("start",{resume:id})
  assert.equal(reopened.archive.queued,1)
  const saved=await call("note",{run:reopened.run,history:"off",checkpoint:"暂停"})
  assert.ok(!saved.archive)
  assert.ok(!(await call("stop",{id})).archive)
  assert.ok(!existsSync(join(root,"原始资料","SweetDream",draft.round,"不归档.md")))
})

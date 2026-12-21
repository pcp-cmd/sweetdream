import {test} from "node:test"
import assert from "node:assert/strict"
import {createHash} from "node:crypto"
import {DatabaseSync} from "node:sqlite"
import {spawnSync} from "node:child_process"
import {tmpdir} from "node:os"
import {dirname,join,resolve} from "node:path"
import {mkdirSync,mkdtempSync,readFileSync,realpathSync,rmdirSync,rmSync,symlinkSync,unlinkSync,writeFileSync} from "node:fs"

const project=realpathSync.native(resolve(import.meta.dirname,"../.."))
const digest=value=>createHash("sha256").update(value).digest("hex")
function fixture(t) {
  const home=mkdtempSync(join(tmpdir(),"sd-旧库-"))
  t.after(()=>{
    assert.equal(dirname(home),resolve(tmpdir()))
    rmSync(home,{recursive:true,force:true,maxRetries:4})
  })
  const root=join(home,"Desktop","SweetDream Research Library")
  const mirror=join(root,"原始资料","历史总库")
  const desktop=join(home,"Desktop","SweetDream Legacy Library")
  const docs=join(home,"Documents","SweetDream Legacy Research Library")
  const data=join(home,"data"), math=join(home,"math")
  const env={...process.env,USERPROFILE:home,HOME:home,SWEETDREAM_DATA_DIR:data,
    SWEETDREAM_MATH_DIR:math,SWEETDREAM_GLOBAL:"0"}
  delete env.SWEETDREAM_GAP_DIR
  function invoke(name,input={},success=true) {
    const p=spawnSync(process.execPath,["--experimental-strip-types","--disable-warning=ExperimentalWarning",
      resolve(import.meta.dirname,"../main.ts"),"dream_"+name],
      {input:JSON.stringify(input),encoding:"utf8",windowsHide:true,env,timeout:12000})
    assert.equal(p.status,success?0:1,p.stdout+p.stderr)
    return JSON.parse(p.stdout)
  }
  return {home,root,mirror,desktop,docs,data,math,env,invoke}
}

test("the desktop library uses the old archive key and stops at the first existing file",t=>{
  const {root,mirror,docs,data,math,invoke}=fixture(t)
  const key=process.platform==="win32"?project.toLowerCase():project
  const archive=join(data,"sweetdream-v4",digest(JSON.stringify([key,"codex-project-v1",math,docs]))+".sqlite")
  for(const d of [root,mirror,docs,dirname(archive)]) mkdirSync(d,{recursive:true})
  const file="原文.md", bytes="第一行\r\n旧结论\r\n"
  writeFileSync(join(docs,file),bytes)
  const old=new DatabaseSync(archive)
  try {
    old.exec("CREATE TABLE studies(id,question,updated,lastNote,steps,next,reason);"+
      "INSERT INTO studies VALUES('old-id','旧题',1,NULL,0,'旧断点',NULL);"+
      "CREATE TABLE sd_versions(id);CREATE TABLE sd_observation(id,task,kind,text);"+
      "INSERT INTO sd_observation VALUES('e','old-id','gap','旧结论');"+
      "CREATE TABLE receipts(evidence,task,source)")
    old.prepare("INSERT INTO receipts VALUES('e','old-id',?)")
      .run(JSON.stringify({kind:"gap",path:file,hash:digest(bytes),from:2}))
  } finally { old.close() }
  const before=digest(readFileSync(archive))
  const status=invoke("status")
  assert.equal(status.storage,digest(archive).slice(0,16))
  assert.equal(status.studies[0].id,"old-id")
  const {run,dirs,goal}=invoke("start",{resume:"old-id"})
  assert.equal(goal.checkpoint,"旧断点")
  assert.equal(dirs.gap,root)
  const version=()=>invoke("memory",{run,id:"e"}).version
  assert.equal(version(),"unchanged")
  writeFileSync(join(mirror,file),"镜像已改")
  assert.equal(version(),"changed")
  writeFileSync(join(mirror,file),bytes)
  assert.equal(version(),"unchanged")
  const check={run,scope:"gap",path:file,quote:"旧结论"}
  const source=invoke("verify",check)
  assert.equal(source.first,2)
  assert.equal(source.path,file)
  const note=invoke("note",{run,text:"带来源的新笔记",sources:[source.id]})
  writeFileSync(join(root,file),"同名新版")
  assert.equal(version(),"changed")
  assert.equal(invoke("memory",{run,id:note.id}).sources[0].version,"changed")
  invoke("verify",check,false)
  unlinkSync(join(root,file))
  unlinkSync(join(mirror,file))
  unlinkSync(join(docs,file))
  rmdirSync(docs)
  assert.equal(version(),"unavailable")
  assert.equal(invoke("status").storage,status.storage)
  assert.equal(invoke("memory",{run,id:note.id}).sources[0].version,"unavailable")
  assert.equal(digest(readFileSync(archive)),before)
})

test("a configured root cannot escape into the default library or follow a linked mirror",t=>{
  const {root,docs,desktop,home,invoke,env}=fixture(t)
  const explicit=join(home,"显式指定")
  for(const d of [root,docs,desktop,explicit]) mkdirSync(d,{recursive:true})
  env.SWEETDREAM_GAP_DIR=explicit
  const {run,dirs}=invoke("start")
  assert.equal(dirs.gap,explicit)
  const check={run,scope:"gap",path:"旧资料.md",quote:"核对文字"}
  for(const d of [root,docs,desktop]) writeFileSync(join(d,check.path),check.quote)
  invoke("verify",check,false)
  invoke("verify",{...check,path:"../Desktop/SweetDream Legacy Library/旧资料.md"},false)
  const link=join(explicit,"原始资料")
  mkdirSync(join(root,"历史总库"))
  writeFileSync(join(root,"历史总库",check.path),check.quote)
  symlinkSync(root,link,process.platform==="win32"?"junction":"dir")
  invoke("verify",check,false)
  writeFileSync(join(explicit,check.path),check.quote)
  assert.equal(invoke("verify",check).first,1)
})

test("native lookup advertises an existing legacy root only while the new one is absent",t=>{
  const {root,docs,desktop,invoke}=fixture(t)
  assert.equal(invoke("start").dirs.gap,root)
  mkdirSync(docs,{recursive:true})
  assert.equal(invoke("start").dirs.gap,docs)
  mkdirSync(desktop,{recursive:true})
  assert.equal(invoke("start").dirs.gap,desktop)
  writeFileSync(join(desktop,"题.md"),"旧目录原文")
  symlinkSync(docs,root,process.platform==="win32"?"junction":"dir")
  const {dirs,run}=invoke("start")
  assert.equal(dirs.gap,root)
  invoke("verify",{run,scope:"gap",path:"题.md",quote:"旧目录原文"},false)
})

// Local administration only. Research calls do not import the cloud connector.
import {backup as sqliteBackup,DatabaseSync} from "node:sqlite"
import {constants,copyFileSync,existsSync,mkdirSync,mkdtempSync,readFileSync,renameSync,rmSync,statSync,writeFileSync} from "node:fs"
import {dirname,join,resolve} from "node:path"
import {file,home,memories,filename,check,configure,digest,publishDocuments,transaction} from "./project.ts"
import {documentRow,localNote,ordered} from "./library.mjs"
import {original} from "./legacy.ts"
import {captionRow,must,Rejected} from "./wire.mjs"
import {ToolError} from "./stdio.ts"
import {createHash} from "node:crypto"
import {researchAudit} from "./research.mjs"

function fail(e){
  return e instanceof Rejected || e instanceof ToolError ? e.message :
    e?.code==="EEXIST" ? "目标已存在，未覆盖。" : "本机存储操作未完成，请核对版本、路径、权限及文件完整性。"
}
const tables={
  topics:"id,question,checkpoint,updated",notes:"*",note_documents:"id,markdown",sources:"*",
  descriptions:"*",description_history:"*",previous_checkpoints:"*",sync_clock:"*",history_source:"*"
}
export function audit(db,root,rebuild=false){
  must(db.prepare("PRAGMA user_version").get().user_version===12,"请先用本机安装程序升级研究库。")
  must(!db.prepare("SELECT 1 FROM sqlite_schema WHERE type IN ('trigger','view')").get(),"库内出现不受支持的触发器或视图。")
  must(db.prepare("PRAGMA integrity_check").get().integrity_check==="ok"&&!db.prepare("PRAGMA foreign_key_check").get(),
    "SQLite 完整性或外键检查失败。")
  const count=table=>db.prepare("SELECT count(*) AS n FROM "+table).get().n
  const total={studies:count("topics"),notes:count("notes"),captions:count("descriptions"),priorCaptions:count("description_history"),
    sources:count("sources"),refs:0,sourceLinks:0,checkpoints:0,previous:count("previous_checkpoints")}
  for(const origin of db.prepare("SELECT singleton,library FROM history_source").iterate())
    must(origin.singleton===1&&/^[a-f0-9]{64}$/.test(origin.library),"历史来源记录不完整。")
  must(total.notes===count("note_documents"),"笔记正文数量不符。")
  const byTopic=new Map(db.prepare("SELECT id,updated,checkpoint,at FROM topics LEFT JOIN sync_clock ON topic=id").all().map(t=>[t.id,t]))
  must(byTopic.size===count("sync_clock"),"断点时钟与课题不匹配。")
  for(const t of byTopic.values()){
    must(Number.isSafeInteger(t.updated)&&t.updated>0&&Number.isSafeInteger(t.at)&&t.at<=t.updated,"课题时间不符。")
    if(t.checkpoint!=null){must(t.at>0&&t.checkpoint.trim());total.checkpoints++}
    else must(t.at===0)
  }
  must(!db.prepare("SELECT 1 FROM previous_checkpoints GROUP BY topic,at HAVING count(*)>1").get(),"同一时刻有不同的历史断点。")
  for(const c of db.prepare("SELECT topic,at,body FROM previous_checkpoints").iterate()){
    const t=byTopic.get(c.topic)
    must(t&&Number.isSafeInteger(c.at)&&c.at>0&&c.at<=t.updated&&c.body?.trim()&&
      (c.at<t.at||c.at===t.at&&c.body===t.checkpoint),"历史断点与课题不符。")
  }
  for(const s of db.prepare("SELECT * FROM sources").iterate()){
    must(/^s-[a-f0-9]{64}$/.test(s.id)&&/^[a-f0-9]{64}$/.test(s.hash)&&["gap","math"].includes(s.scope)
      &&s.first>=1&&s.last>=s.first&&/\.md$/i.test(s.path)&&!s.path.split(/[\\/]/).some(p=>!p||/[:\0]|[. ]$/.test(p)),
      "来源记录不完整。")
  }
  const rows=db.prepare("SELECT * FROM notes ORDER BY rowid").all()
  const ids=new Map(rows.map(r=>[r.id,r]))
  const links=[]
  const research=researchAudit(db,rebuild)
  const mirrors={missing:0,edited:0,pending:db.prepare("SELECT count(*) AS n FROM note_documents WHERE pending=1").get().n}
  for(const r of rows){
    const {meta,body,sources}=documentRow(db,r)
    must(byTopic.has(r.topic)&&body.trim()&&Array.isArray(meta.refs)&&Array.isArray(sources),"笔记元数据有误。")
    research.check(r,meta)
    const internal=[]
    for(const id of meta.refs){
      if(ids.has(id))internal.push(id)
      else{
        must(typeof id==="string"&&original(r.topic,id,"project"),"存在无法解析的笔记关联，未忽略。")
        total.legacyRefs=(total.legacyRefs??0)+1
      }
    }
    links.push({id:r.id,refs:internal})
    total.refs+=meta.refs.length
    total.sourceLinks+=sources.length
    const path=filename(r.id,root??memories)
    if(root){
      if(!check(path))mirrors.missing++
      else if(digest(readFileSync(path))!==r.hash)mirrors.edited++
    }
  }
  ordered(links)
  must(!db.prepare("SELECT 1 FROM description_history h LEFT JOIN descriptions d USING(id) WHERE d.id IS NULL OR h.revision>=d.revision").get(),
    "历史概括的修订号有冲突。")
  for(const c of db.prepare("SELECT * FROM descriptions UNION ALL SELECT * FROM description_history").iterate()){
    const item=captionRow({...c,id:c.id.slice(2)})
    must(ids.has(c.id)&&item.hash===digest(JSON.stringify(localNote(db,ids.get(c.id)))),"概括引用的笔记版本不匹配。")
  }
  // Independent of run hashes, SQLite page layout and optional Markdown copies.
  const hash=createHash("sha256")
  for(const [name,cols] of Object.entries(tables)){
    hash.update(name+"\n")
    for(const row of db.prepare("SELECT "+cols+" FROM "+name+(name==="previous_checkpoints"?" ORDER BY topic,at,body":name==="description_history"?" ORDER BY id,revision":" ORDER BY 1")).iterate())
      hash.update(JSON.stringify(row)+"\n")
  }
  return {verified:true,local:total,contentHash:hash.digest("hex"),...research.result(),...(root?{mirrors}:{})}
}

function openRead(path){
  must(check(path),"找不到 SQLite 研究库。")
  for(const s of ["-wal","-shm","-journal"])check(path+s)
  // An interrupted writer may have spilled pages. SQLite needs permission to
  // roll those pages back on first access, even though every query is read-only.
  // Only the active local notebook is eligible, never an external input.
  const recover=path===file&&check(path+"-journal")
  const db=new DatabaseSync(path,{readOnly:!recover})
  try{db.exec("PRAGMA trusted_schema=OFF; PRAGMA busy_timeout=60000; PRAGMA query_only=ON");return db}
  catch(e){db.close();throw e}
}
export function inspect(path=file,root=memories){
  if(root && existsSync(root))check(root,true)
  const db=openRead(path)
  try{
    db.exec("BEGIN")
    return audit(db,root)
  } finally {db.close()}
}
function staging(parent){
  must(check(parent,true),"请先选择已存在的本机目录。")
  const tmp=mkdtempSync(join(parent,".sd-temp-"))
  const first=statSync(tmp,{bigint:true})
  return {tmp,cleanup(){
    if(check(tmp,true)){
      const now=statSync(tmp,{bigint:true})
      must(now.dev===first.dev&&now.ino===first.ino&&dirname(tmp)===parent)
      rmSync(tmp,{recursive:true,maxRetries:4})
    }
  }}
}
async function copyDatabase(from,to){
  const db=openRead(from)
  try {await sqliteBackup(db,to)}
  finally {db.close()}
}
export async function backupTo(target){
  const path=resolve(target),sum=path+".sha256"
  must(!check(path)&&!check(sum),"目标备份已存在，未覆盖。")
  const {tmp,cleanup}=staging(dirname(path))
  try{
    const staged=join(tmp,"state.sqlite")
    await copyDatabase(file,staged)
    const db=new DatabaseSync(staged)
    let info
    try{
      configure(db)
      info=audit(db)
      db.exec("PRAGMA secure_delete=ON; UPDATE topics SET run=NULL;")
    } finally { db.close() }
    const sha256=digest(readFileSync(staged))
    copyFileSync(staged,path,constants.COPYFILE_EXCL)
    must(digest(readFileSync(path))===sha256,"备份文件复核失败。")
    writeFileSync(sum,sha256+"\n",{flag:"wx",mode:0o600,flush:true})
    return {...info,path,sha256}
  } finally {cleanup()}
}
export async function restoreFrom(source,folder=home){
  const path=resolve(source),target=resolve(folder)
  must(!check(target,true),"还原只接受不存在的新目录，未替换任何现有研究库。")
  must(check(path)&&check(path+".sha256"),"需要备份和配套校验文件。")
  const expected=readFileSync(path+".sha256","utf8").trim()
  must(/^[0-9a-f]{64}$/.test(expected)&&digest(readFileSync(path))===expected,"备份文件指纹不符，未还原。")
  if(target===home)mkdirSync(dirname(target),{recursive:true,mode:0o700})
  const {tmp,cleanup}=staging(dirname(target))
  try{
    const output=join(tmp,"state.sqlite"),root=join(tmp,"memories")
    mkdirSync(root,{mode:0o700})
    copyFileSync(path,output,constants.COPYFILE_EXCL)
    must(digest(readFileSync(output))===expected,"备份在还原途中发生变化。")
    const db=new DatabaseSync(output)
    let info
    try{
      configure(db)
      info=audit(db)
      db.exec("UPDATE topics SET run=NULL; UPDATE note_documents SET pending=1")
      must(publishDocuments(db,root)===0,"未完成笔记副本还原。")
      const checkCopy=audit(db,root)
      must(checkCopy.contentHash===info.contentHash&&!checkCopy.mirrors.missing&&!checkCopy.mirrors.edited)
    } finally {db.close()}
    must(!check(target,true))
    renameSync(tmp,target)
    return {...info,restored:target}
  } finally {cleanup()}
}

export async function localSync(mode,signal){
  try{
    if(mode==="pull"){
      const {exportHistory,boundLibrary}=await import("./connector.mjs")
      const {importHistory}=await import("./sync.mjs")
      const packet=await exportHistory(signal)
      const result=importHistory(packet,boundLibrary(),signal)
      return {...result,...inspect()}
    }
    const info=existsSync(file)?inspect():{empty:true}
    const status={mode,storage:"sqlite",offline:true,localOnly:true,cloudCompared:false,aligned:false,...info}
    return mode==="check"?status:{...status,disabled:true,warning:"本机版不上传或双向合并。显式 pull 可只读导入历史。"}
  }catch(e){throw new ToolError(fail(e))}
}

export async function admin([action,path,extra,...rest]){
  try{
    let result
    must(!rest.length&&(!extra||action==="restore"),"请核对本机存储命令。")
    if(action==="check"&&!path)result=existsSync(file)?inspect():{storage:"sqlite",empty:true}
    else if(action==="reindex"&&!path)result=transaction(false,db=>audit(db,memories,true))??{storage:"sqlite",empty:true}
    else if(action==="migrate"&&!path){
      result=transaction(true,db=>audit(db,memories))
    } else if(action==="mirrors"&&!path){
      transaction(false,db=>{
        for(const {id} of db.prepare("SELECT id FROM notes").all()){
          if(!check(filename(id)))db.prepare("UPDATE note_documents SET pending=1 WHERE id=?").run(id)
        }
      })
      result=inspect()
    } else if(action==="backup"&&path)result=await backupTo(path)
    else if(action==="restore"&&path)result=await restoreFrom(path,extra)
    else if(action==="export-cloud"&&path){
      const {exportHistory}=await import("./connector.mjs")
      must(!check(resolve(path)),"历史文件已存在，未覆盖。")
      const packet=await exportHistory()
      const data=JSON.stringify(packet)
      writeFileSync(path,data,{flag:"wx",mode:0o600,flush:true})
      must(readFileSync(path,"utf8")===data,"导出文件复核失败。")
      const {studies,notes,captions,checkpoints}=packet.data
      result={readOnlyCloud:true,sha256:packet.sha256,studies:studies.length,notes:notes.length,captions:captions.length,checkpoints:checkpoints.length}
    }else if(action==="import"&&path){
      const {boundLibrary}=await import("./connector.mjs")
      const {importHistory}=await import("./sync.mjs")
      must(check(resolve(path)),"找不到导入文件。")
      result={...importHistory(JSON.parse(readFileSync(path,"utf8")),boundLibrary()),...inspect()}
    }else throw new Rejected("可用操作为 check、migrate、mirrors、reindex、backup、restore、export-cloud、import。")
    console.log(JSON.stringify(result))
  }catch(e){
    console.error(JSON.stringify({error:fail(e)}))
    process.exitCode=1
  }
}

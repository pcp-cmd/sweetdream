// Codex command hooks. No raw model, notebook or tool text is promoted to instructions.
import {createHash} from "node:crypto"
import {lstatSync,readFileSync} from "node:fs"
import {join,resolve} from "node:path"
import {DatabaseSync} from "node:sqlite"
import {pathToFileURL} from "node:url"
import {questions,proof} from "./questions.mjs"
import app from "./package.json" with {type:"json"}

const bank=new Map([questions,proof].flatMap((group,i)=>Object.entries(group).map(([k,v])=>[i+"."+k,v])))
const digest=s=>createHash("sha256").update(s).digest("hex")
const allowed=/^mcp__sweetdream_local__dream_(start|note|memory|stop)$/
const ttl=6*60*60*1000
function regular(path){
  const stat=lstatSync(path,{throwIfNoEntry:false})
  if(stat&&(!stat.isFile()||stat.nlink!==1))throw Error()
  return !!stat
}
function open(path,readOnly){
  for(const suffix of ["","-wal","-shm","-journal"])regular(path+suffix)
  const db=new DatabaseSync(path,{readOnly})
  db.exec("PRAGMA trusted_schema=OFF; PRAGMA busy_timeout=200")
  return db
}
// Verify only the active run and its revision, never read a notebook body.
function revision(base,token){
  const path=join(base,"data","notebooks","shared-v1","state.sqlite")
  if(!token||!regular(path))return
  const db=open(path,true)
  try{
    const row=db.prepare("SELECT updated,(SELECT id FROM notes WHERE topic=t.id ORDER BY created DESC,rowid DESC LIMIT 1) AS tail FROM topics t WHERE run=?").get(token)
    if(row)return digest(JSON.stringify(row))
  }finally{db.close()}
}
function parse(result){
  if(!result||result.isError||result.content?.length!==1)return
  const part=result.content[0]
  if(part?.type!=="text"||typeof part.text!=="string")return
  try{return JSON.parse(part.text)}catch{return}
}
function questionKey(review){
  if(review?.optional!==true||review.untrusted!==true)return
  for(const [key,text] of bank)if(text===review.question)return key
}
function emit(event,key,resume=false){
  const question=bank.get(key)
  if(!question)return {}
  const prefix=resume?"SD, only if this issue is still open: ":"SD (optional): "
  return {hookSpecificOutput:{hookEventName:event,additionalContext:prefix+question}}
}
export function handle(e,base,now=Date.now()){
  const event=e?.hook_event_name,session=e?.session_id
  if(typeof session!=="string"||!session||!e.cwd||typeof e.cwd!=="string"||e.agent_id)return {}
  const returning=event==="SessionStart"
  const op=allowed.exec(e.tool_name)?.[1]
  if(returning?!["resume","compact"].includes(e.source):event!=="PostToolUse"||!op)return {}
  const scope=digest(JSON.stringify([session,e.cwd,app.edition]))
  const file=join(base,"hook-state.sqlite")
  const a=e.tool_input??{},data=parse(e.tool_response)
  const muted=op==="stop"||a.history==="off"||a.hints===false||!data
  const key=!muted&&(op!=="memory"||a.view==="research")?questionKey(data.review):undefined
  if(!regular(file)&&!key)return {}
  const db=open(file,false)
  try{
    db.exec("BEGIN IMMEDIATE; CREATE TABLE IF NOT EXISTS hints(scope TEXT PRIMARY KEY,token TEXT,revision TEXT,method TEXT,expires INTEGER)")
    db.prepare("DELETE FROM hints WHERE expires<=? OR expires>?").run(now,now+ttl)
    const previous=db.prepare("SELECT * FROM hints WHERE scope=?").get(scope)
    const drop=()=>db.prepare("DELETE FROM hints WHERE scope=?").run(scope)
    if(returning){
      if(!previous)return {}
      drop()
      return revision(base,previous.token)===previous.revision?emit(event,previous.method,true):{}
    }
    const raw=op==="start"?data?.run:a.run
    const token=typeof raw==="string"&&/^sd8_[abde][0-9a-f]{48}$/.test(raw)?digest(raw):null
    if(!muted&&op==="memory"&&a.view!=="research"&&token&&token===previous?.token)return {}
    drop()
    if(!key||!token&&!(op==="memory"&&a.topic&&!a.run))return {}
    if(!token||a.focus||a.blocker||data.review.from==="focus")return emit(event,key)
    const rev=revision(base,token)
    if(!rev)return {}
    db.prepare("INSERT INTO hints VALUES(?,?,?,?,?)").run(scope,token,rev,key,now+ttl)
    db.exec("DELETE FROM hints WHERE rowid IN (SELECT rowid FROM hints ORDER BY expires DESC,rowid DESC LIMIT -1 OFFSET 128)")
    return previous?.token===token&&previous.method===key?{}:emit(event,key)
  }finally{
    try{if(db.isTransaction)db.exec("COMMIT")}finally{db.close()}
  }
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
  let reply={}
  try{
    const event=JSON.parse(readFileSync(0,"utf8").replace(/^\uFEFF/,""))
    reply=handle(event,resolve(import.meta.dirname,"../.."))
  }catch{ /* An unavailable hook never blocks the normal tool reply. */ }
  process.stdout.write(JSON.stringify(reply))
}

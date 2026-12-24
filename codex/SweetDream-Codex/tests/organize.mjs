import {test} from "node:test"
import assert from "node:assert/strict"
import {spawnSync} from "node:child_process"
import {randomUUID} from "node:crypto"
import {DatabaseSync} from "node:sqlite"
import {mkdtempSync,mkdirSync,existsSync,readFileSync,writeFileSync,appendFileSync,rmSync,readdirSync} from "node:fs"
import {tmpdir} from "node:os"
import {join, resolve, dirname} from "node:path"

const root=resolve(import.meta.dirname,"../..")
const optional=join(root,"SweetDream-Codex","node_modules","@obelisk-apps","cli","package.json")
const skip=existsSync(optional)?false:"optional AGPL organizer not installed"
const flags=["--experimental-strip-types","--disable-warning=ExperimentalWarning"]
function fixture(t) {
  const temp=mkdtempSync(join(tmpdir(),"sd-organize-"))
  t.after(()=>{
    assert.equal(dirname(temp),resolve(tmpdir()))
    rmSync(temp,{recursive:true,force:true,maxRetries:4})
  })
  const home=join(temp,"codex"), data=join(temp,"data"), other=join(temp,"other"), id=randomUUID()
  const env={...process.env,CODEX_HOME:home,CODEX_THREAD_ID:id,OBELISK_HOME:join(temp,"outside-index"),
    SWEETDREAM_DATA_DIR:data,SWEETDREAM_HISTORY_PROJECTS:"[]",SWEETDREAM_HISTORY:"",SWEETDREAM_OBELISK_DB:"",
    SWEETDREAM_MATH_DIR:join(temp,"math"), SWEETDREAM_GAP_DIR:join(temp,"gap")}
  function run(script,args=[],input={},status=0) {
    const p=spawnSync(process.execPath,[...flags,"SweetDream-Codex/"+script,...args],
      {cwd:root,env,input:JSON.stringify(input),timeout:12000,windowsHide:true,encoding:"utf8"})
    assert.equal(p.status,status,p.stderr+p.stdout)
    return JSON.parse(p.stdout)
  }
  const prepare=(args=[],status=0)=>run("organize.mjs",args,{},status)
  const call=(action,args={})=>run("main.ts",["dream_"+action],args)
  let n=0
  const line=(type,payload)=>JSON.stringify({type,payload,timestamp:new Date(Date.UTC(2026,11,1,10,0,n++)).toISOString()})+"\n"
  const question=message=>line("event_msg",{type:"user_message",message})
  const answer=message=>line("event_msg",{type:"agent_message",message})
  const session=(cwd,body,thread=randomUUID(),folder="sessions")=>{
    const dir=join(home,folder,"2026","12","01")
    mkdirSync(dir,{recursive:true})
    const file=join(dir,"rollout-2026-12-01T10-00-00-"+thread+".jsonl")
    writeFileSync(file,line("session_meta",{id:thread,cwd,timestamp:"2026-12-01T10:00:00.000Z",source:"cli"})+
      line("turn_context",{cwd,model:"test"})+body)
    return file
  }
  return {env,prepare,call,run,session,line,question,answer,id,data,other}
}

test("real Obelisk outputs ordinary files, preserves context, restricts scope and never writes research notes",{skip},t=>{
  const {env,session,question,answer,line,prepare,id,data,other}=fixture(t)
  const old=randomUUID()
  const tool=(name,key,output)=>line("response_item",{type:"function_call",name,call_id:key,arguments:"PRIVATE_ARGUMENT"})+
    line("response_item",{type:"function_call_output",call_id:key,output})
  const file=session(root,question("为什么放弃？")+answer("上次把逐点成立误当成一致成立。")+
    line("event_msg",{type:"agent_reasoning",text:"PRIVATE_MARKER"})+answer("token=private-fake")+
    tool("demo_calc","a","示例结果 42")+tool("mcp__sweetdream__dream_start","b","INTERNAL_ONLY")+
    answer("后来找到了反例。"),old)
  session(root,question("THIS_THREAD"),id)
  session(other,question("OTHER_PROJECT"))
  session(root,answer("已归档"),randomUUID(),"archived_sessions")
  const paths=prepare()
  assert.equal(paths.ok,true)
  assert.doesNotMatch(JSON.stringify(paths),/反例|示例结果/)
  const text=readFileSync(paths.jsonl,"utf8")
  assert.match(text,/已归档/)
  assert.doesNotMatch(text,/OTHER_PROJECT|THIS_THREAD|PRIVATE_|private-fake|INTERNAL_ONLY/)
  const rows=text.trim().split("\n").map(s=>JSON.parse(s)).filter(r=>r.session==="codex:"+old)
  assert.deepEqual(rows.map(r=>r.text||r.result),["为什么放弃？","上次把逐点成立误当成一致成立。","示例结果 42","后来找到了反例。"])
  assert.equal(rows[2].tool,"demo_calc")
  const db=new DatabaseSync(paths.sqlite,{readOnly:true})
  try {
    assert.equal(db.prepare("select count(*) as n from sessions").get().n,2)
    assert.equal(db.prepare("select uuid from messages where text like ?").get("%逐点成%").uuid,rows[1].message)
    assert.equal(db.prepare("select count(*) as n from tool_results where content is not null").get().n,1)
  } finally {db.close()}
  appendFileSync(file,answer("追加的发现"))
  assert.equal(prepare().records,paths.records+1)
  assert.equal(prepare().records,paths.records+1)
  assert.equal(readFileSync(paths.jsonl,"utf8").split("追加的发现").length,2)
  env.CODEX_THREAD_ID=old
  const reopened=prepare()
  assert.doesNotMatch(readFileSync(reopened.jsonl,"utf8"),/追加的发现|示例结果/)
  const reopenedDb=new DatabaseSync(reopened.sqlite,{readOnly:true})
  try {
    assert.equal(reopenedDb.prepare("select count(*) as n from sessions where id=?").get("codex:"+old).n,0)
  } finally {reopenedDb.close()}
  assert(!existsSync(join(data,"notebooks")))
  assert(!existsSync(env.OBELISK_HOME))
})

test("only explicitly configured extra projects can appear, with separate caches",{skip},t=>{
  const {env,session,question,prepare,other}=fixture(t)
  session(other,question("OLD_PROJECT"))
  const local=prepare()
  assert.equal(local.records,0)
  env.SWEETDREAM_HISTORY_PROJECTS=JSON.stringify([other])
  const both=prepare()
  assert.notEqual(local.sqlite,both.sqlite)
  assert.match(readFileSync(both.jsonl,"utf8"),/OLD_PROJECT/)
  env.SWEETDREAM_HISTORY_PROJECTS="[]"
  assert.equal(prepare().records,0)
  env.SWEETDREAM_HISTORY_PROJECTS='["."]'
  assert.equal(prepare([],1).ok,false)
})

test("an output appended after an earlier refresh keeps its tool association",{skip},t=>{
  const {session,prepare,line}=fixture(t)
  const file=session(root,line("response_item",{type:"function_call",name:"calc",call_id:"z",arguments:"{}"})+
    line("response_item",{type:"function_call",name:"dream_start",call_id:"no",arguments:"{}"}))
  const initial=prepare()
  assert.equal(initial.records,1)
  appendFileSync(file,line("response_item",{type:"function_call_output",call_id:"z",output:"LATE_OUTPUT"})+
    line("response_item",{type:"function_call_output",call_id:"no",output:"HIDDEN_OUTPUT"}))
  const follow=prepare()
  assert.match(readFileSync(follow.jsonl,"utf8"),/LATE_OUTPUT/)
  assert.doesNotMatch(readFileSync(follow.jsonl,"utf8"),/HIDDEN_OUTPUT/)
  const db=new DatabaseSync(follow.sqlite,{readOnly:true})
  try {assert.equal(db.prepare("select count(*) as n from tool_results where content is not null").get().n,1)}
  finally {db.close()}
})

test("organizer has no query input and cannot change research checkpoints or notes",{skip},t=>{
  const {env,prepare,call,data,session,answer}=fixture(t)
  session(root,answer("普通记录"))
  const {run,goal}=call("start")
  session(root,answer("写入编号 "+run))
  call("note",{run,checkpoint:"保持"})
  const before=call("status",{id:goal.id})
  for(const args of [["--query","x"],["--search","x"],["--sql","test"],["keyword"]])
    assert.equal(prepare(args,1).ok,false)
  env.SWEETDREAM_HISTORY="off"
  assert.equal(prepare([],1).ok,false)
  assert(!existsSync(join(data,"organized")))
  delete env.SWEETDREAM_HISTORY
  assert.equal(prepare().records,1)
  assert.deepEqual(call("status",{id:goal.id}),before)
  call("stop",{run})
  assert.equal(call("status",{id:goal.id}).checkpoint,"保持")
})

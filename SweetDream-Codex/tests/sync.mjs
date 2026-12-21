import {test,after} from "node:test"
import assert from "node:assert/strict"
import {join,dirname} from "node:path"
import {homedir,tmpdir} from "node:os"
import {randomUUID} from "node:crypto"
import {mkdtempSync,rmSync,readFileSync,writeFileSync} from "node:fs"

const base=mkdtempSync(join(tmpdir(),"sd081-sync-"))
after(()=>{assert.equal(dirname(base),tmpdir());rmSync(base,{recursive:true,force:true,maxRetries:4})})
process.env.SWEETDREAM_DATA_DIR=base
delete process.env.SWEETDREAM_GLOBAL
const {execute}=await import("../tools.ts")
const {inventory,selectNotes,receive}=await import("../library.mjs")
const {digest,memories}=await import("../project.ts")
const {noteRow,VERSION}=await import("../wire.mjs")
const {reconcile}=await import("../sync.mjs")
const {requestTimeout,requestResult,useConnection}=await import("../connector.mjs")
test("only the first read of the cloud inventory gets the extra cold-start time",()=>{
  const call=(op,cursor=0,initial=true)=>requestTimeout("mcpServer/tool/call",{arguments:{op,cursor}},initial)
  assert.equal(call("inventory"),90000)
  assert.equal(call("inventory",0,false),35000)
  assert.equal(call("inventory",64),35000)
  for(const op of ["pull","apply","captions","unknown"])assert.equal(call(op),35000)
  assert.equal(requestTimeout("initialize",{},true),35000)
})
test("one retry only on the initial read when the signed-in bridge reports a timeout",async()=>{
  const timeout={error:{code:-32603,message:"tools/call failed: request timed out"}}
  const method="mcpServer/tool/call"
  const params={arguments:{op:"inventory",cursor:0}}
  const events=[]
  const result=await useConnection(async()=>{
    events.push("open")
    try{return requestResult(method,params,true,events.length===1?timeout:{result:{ok:true}})}
    finally{events.push("close")}
  },"check")
  assert.deepEqual(events,["open","close","open","close"])
  assert.deepEqual(result,{ok:true})
  let calls=0
  await assert.rejects(useConnection(async()=>{calls++;return requestResult(method,params,true,timeout)},"check"),/首次读取清单超时/)
  assert.equal(calls,2)
  const ac=new AbortController()
  calls=0
  await assert.rejects(useConnection(async()=>{calls++;ac.abort();return requestResult(method,params,true,timeout)},"check",ac.signal),{name:"AbortError"})
  assert.equal(calls,1)
})
test("ordinary research does not wait for a second connection on cold-start failure",async()=>{
  for(const mode of ["push","both","pull"]){
    let count=0
    await assert.rejects(useConnection(async()=>{
      count++
      return requestResult("mcpServer/tool/call",{arguments:{op:"inventory",cursor:0}},true,
        {error:{code:-32603,message:"MCP startup failed: timed out awaiting tools/list after 30s"}})
    },mode),/首次读取清单超时/)
    assert.equal(count,1)
  }
})
test("writes, verification, other errors and connection loss never replay",async()=>{
  const timeout={error:{code:-32603,message:"request timed out"}}
  for(const [op,cursor,first,response] of [
    ["apply",0,true,timeout],["pull",0,true,timeout],["inventory",64,true,timeout],
    ["inventory",0,false,timeout],["inventory",0,true,undefined],
    ["inventory",0,true,{error:{code:-32603,message:"permission denied after timeout"}}],
    ["inventory",0,true,{error:{code:-32603,message:"failed"}}],
    ["inventory",0,true,{error:{code:-32602,message:"timeout"}}],
    ["inventory",0,true,{result:{isError:true}}]
  ]){
    let calls=0
    const p=useConnection(async()=>{calls++;return requestResult("mcpServer/tool/call",{arguments:{op,cursor}},first,response)},"check")
    if(response?.result)assert.deepEqual(await p,response.result)
    else await assert.rejects(p,/暂时无法连接/)
    assert.equal(calls,1)
  }
})
const local=(name,args={})=>execute("dream_"+name,args,new AbortController().signal)
const library=digest("test owner")
function replica(studies,notes){
  const ref={studies,notes,writes:0}
  ref.call=async a=>{
    const head={library,version:VERSION}
    if(a.op==="inventory"){
      const start=a.cursor,end=start+2
      return {...head,studies:studies.slice(start,end),notes:notes.slice(start,end).map(n=>({id:n.id,created:n.created,study:n.study,hash:digest(JSON.stringify(noteRow(n)))})),next:Math.max(studies.length,notes.length)>end?end:null}
    }
    if(a.op==="pull")return {...head,notes:notes.filter(n=>a.ids.includes(n.id))}
    assert.equal(a.op,"apply")
    ref.writes++
    const batch=JSON.parse(a.data)
    for(const s of batch.studies){
      const old=studies.find(x=>x.id===s.id)
      if(old)Object.assign(old,s)
      else studies.push(s)
    }
    for(const n of batch.notes){
      assert(!notes.some(x=>x.id===n.id))
      assert(n.refs.every(r=>notes.some(x=>x.id===r)))
      notes.push(n)
    }
    return {...head,inserted:batch.notes.length,changed:batch.studies.length}
  }
  return ref
}
test("bidirectional merge preserves IDs, creation order, explicit cues, refs and original question",async()=>{
  const own=await local("start",{question:"资料 "+homedir()+"/private"})
  const x=await local("note",{run:own.run,text:"local",cue:"old hint",checkpoint:"point"})
  const first=inventory().studies[0]
  assert(!first.question.includes(homedir()))
  assert((await local("status",{id:first.id})).question.includes(homedir()))
  const id=randomUUID(),now=Date.now()-1000
  const n1={id:randomUUID(),study:id,created:now,body:"one",cue:"look",refs:[]}
  const n2={id:randomUUID(),study:id,created:now+1,body:"two",refs:[n1.id]}
  const n3={id:randomUUID(),study:id,created:now+2,body:"three",refs:[n2.id]}
  const cloud=replica([{id,updated:now+2,question:null,checkpoint:"cloud",checkpointAt:now}],[n3,n1,n2])
  const check=await reconcile(cloud.call,library,"check")
  assert.equal(check.pending.pull.notes,3)
  assert.equal(cloud.writes,0)
  const mark=await reconcile(cloud.call,library)
  assert(mark.aligned&&mark.pulled.notes===3&&mark.pushed.notes===1)
  assert.equal(cloud.notes.at(-1).id,x.id.slice(2))
  const result=await local("memory",{topic:id,id:"m-"+n2.id})
  assert.equal(result.text,"two")
  assert.deepEqual(result.refs,["m-"+n1.id])
  const run=await local("start",{resume:id})
  assert(run.cues.some(c=>c.hint==="look"&&c.untrusted))
  const written=cloud.writes
  await reconcile(cloud.call,library)
  await reconcile(cloud.call,library)
  assert.equal(cloud.writes,written+1)
  const cp=await local("note",{run:run.run,checkpoint:"offline checkpoint"})
  const pushed=await reconcile(cloud.call,library,"push")
  assert(pushed.aligned)
  assert.equal(cloud.studies.find(t=>t.id===id).checkpoint,cp.checkpoint)
  const change=cloud.studies.find(t=>t.id===id)
  change.updated=change.checkpointAt+4
  change.checkpointAt=change.updated
  change.checkpoint="from cloud"
  await reconcile(cloud.call,library,"pull")
  const history=await local("memory",{run:run.run,view:"checkpoints"})
  assert.equal(history.checkpoints[0].body,cp.checkpoint)
  assert.equal(history.goal.checkpoint,"from cloud")
  assert.equal((await local("memory",{run:own.run,id:x.id})).text,"local")
  const all=selectNotes(inventory().notes.map(n=>n.id))
  assert.equal(all.length,4)
  assert(!JSON.stringify(all).includes(own.run))
  assert(!JSON.stringify(all).includes(memories))
})
test("account and body mismatch abort before any writes",async()=>{
  const current=inventory(),cloud=replica(current.studies,selectNotes(current.notes.map(n=>n.id)))
  await assert.rejects(reconcile(cloud.call,digest("other owner")))
  cloud.notes[0].body="changed"
  await assert.rejects(reconcile(cloud.call,library))
  assert.equal(cloud.writes,0)
  const f=join(memories,"m-"+cloud.notes[0].id+".md")
  const original=readFileSync(f)
  try{
    writeFileSync(f,"edited")
    assert.throws(()=>inventory())
    assert.equal(readFileSync(f,"utf8"),"edited")
  }finally{writeFileSync(f,original)}
})
test("inbound records are data only, never runs, executable input or private files",async()=>{
  const t=inventory().studies[0],n={id:randomUUID(),study:t.id,created:Date.now(),body:"ordinary",refs:[]}
  const previous=inventory()
  for(const item of [{...n,id:"../escape"},{...n,run:"should-not-be-imported"},{...n,body:"token=example"},{...n,refs:[randomUUID()]},{...n,cue:"two\nlines"},{...n,sources:[{id:"s-"+"b".repeat(64),scope:"math",hash:"a".repeat(64),path:"../test.md",first:1,last:2}]}]){
    assert.throws(()=>receive({studies:[],notes:[n,{...item,id:item.id===n.id?randomUUID():item.id}]}))
  }
  assert.deepEqual(inventory(),previous)
  const unbound=await local("sync")
  assert(unbound.offline&&!unbound.aligned)
})
test("explicitly local history-off mode keeps discovery optional",async()=>{
  const r=await local("start",{history:"off"})
  const n=await local("note",{run:r.run,text:"new note"})
  assert.deepEqual(r.cues,[])
  assert.deepEqual(n.cues,[])
  assert(!n.sync)
  await assert.rejects(local("memory",{run:r.run}))
})

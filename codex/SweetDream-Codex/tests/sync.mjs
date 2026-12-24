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
const {capture,importHistory}=await import("../sync.mjs")
const {inspect}=await import("../storage.mjs")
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
function replica(studies,notes,captions=[],records=[]){
  const events=[]
  const call=async a=>{
    events.push(a.op)
    const head={library,version:VERSION}
    if(a.op==="inventory"){
      const start=a.cursor,end=start+2
      return {...head,catalog:1,studies:studies.slice(start,end),captions:captions.slice(start,end),
        notes:notes.slice(start,end).map(n=>({id:n.id,created:n.created,study:n.study,hash:digest(JSON.stringify(noteRow(n)))})),
        next:Math.max(studies.length,notes.length,captions.length)>end?end:null}
    }
    assert.equal(a.op,"pull")
    assert(a.ids.length<=8)
    return {...head,notes:notes.filter(n=>a.ids.includes(n.id)).reverse()}
  }
  const history=async(id,start)=>{
    events.push("checkpoints")
    const xs=records.filter(x=>x.study===id)
    return {study:studies.find(t=>t.id===id),items:xs.slice(start,start+2).map(({at,body})=>({at,body})),next:xs.length>start+2?start+2:null}
  }
  return {call,history,events}
}
const hashPacket=data=>({data,sha256:digest(JSON.stringify(data))})
const now=Date.now()-60000,id=randomUUID()
const t={id,question:"研究",checkpoint:"cloud",updated:now+100,checkpointAt:now}
const ns=[]
for(let i=0;i<11;i++)ns.push({id:randomUUID(),study:id,created:now+i,body:"第 "+i+" 条",refs:i?[ns[i-1].id]:[],cue:i===10?"look":null})
const title={id:ns[0].id,revision:2,summary:"两次取值不同。",hash:digest(JSON.stringify(noteRow(ns[0])))}
const history=Array.from({length:5},(_,i)=>({study:id,at:now-i-1,body:"prior-"+i}))
const source=replica([t],[...ns].reverse(),[title],history)
const packet=await capture(source.call,library,source.history)

test("multi-page, read-only export and repeatable, topologically ordered import keep local data",async()=>{
  assert.deepEqual(new Set(source.events),new Set(["inventory","pull","checkpoints"]))
  assert.equal(source.events.filter(x=>x==="pull").length,2)
  assert.equal(source.events.filter(x=>x==="checkpoints").length,3)
  const own=await local("start",{question:"资料 "+homedir()+"/private"})
  const x=await local("note",{run:own.run,text:"local",cue:"old hint",checkpoint:"point"})
  const first=inventory().studies[0]
  assert(!first.question.includes(homedir()))
  assert((await local("status",{id:first.id})).question.includes(homedir()))
  const mark=importHistory(packet,library)
  assert.deepEqual(mark.pulled,{studies:1,notes:11,captions:1,checkpoints:5})
  assert.equal(inspect().local.refs,10)
  const before=inspect()
  assert.deepEqual(importHistory(packet,library).pulled,{studies:0,notes:0,captions:0,checkpoints:0})
  assert.deepEqual(inspect(),before)
  const result=await local("memory",{topic:id,id:"m-"+ns[1].id})
  assert.equal(result.text,ns[1].body)
  assert.deepEqual(result.refs,["m-"+ns[0].id])
  const run=await local("start",{resume:id})
  assert(run.cues.some(c=>c.hint==="look"&&c.untrusted))
  assert.equal((await local("memory",{topic:id,view:"index"})).items.at(-1).hint,title.summary)
  await local("note",{run:run.run,checkpoint:"offline checkpoint"})
  importHistory(packet,library)
  const cp=await local("memory",{run:run.run,view:"checkpoints"})
  assert.equal(cp.goal.checkpoint,"offline checkpoint")
  assert.deepEqual(cp.checkpoints.map(c=>c.body),["cloud",...history.map(c=>c.body)])
  assert.equal((await local("memory",{run:own.run,id:x.id})).text,"local")
  const all=selectNotes(inventory().notes.map(n=>n.id))
  assert.equal(all.length,12)
  assert(!JSON.stringify(all).includes(own.run))
  assert(!JSON.stringify(all).includes(memories))
  const path=x.path,raw=readFileSync(path)
  try{
    writeFileSync(path,"edited")
    assert.equal(inspect().mirrors.edited,1)
    assert.equal(selectNotes([x.id.slice(2)])[0].body,"local")
    assert.equal(readFileSync(path,"utf8"),"edited")
  }finally{writeFileSync(path,raw)}
})
test("owner mismatch, changed pages, body mismatch and cancellation leave the notebook untouched",async()=>{
  const before=inspect(),other=digest("other owner")
  await assert.rejects(capture(source.call,other,source.history))
  assert.throws(()=>importHistory(packet,other))
  assert.throws(()=>importHistory(hashPacket({...packet.data,library:other})))
  const corrupt=async a=>{
    const r=structuredClone(await source.call(a))
    if(a.op==="pull")r.notes[0].body="changed"
    return r
  }
  await assert.rejects(capture(corrupt,library,source.history))
  let page0=0
  const changed=async a=>{
    const r=structuredClone(await source.call(a))
    if(a.cursor===0&&++page0===2)r.studies[0].question="edited"
    return r
  }
  await assert.rejects(capture(changed,library,source.history))
  await assert.rejects(capture(source.call,library,async()=>({study:t,items:[],next:0})))
  const abort=new AbortController()
  abort.abort()
  assert.throws(()=>importHistory(packet,library,abort.signal),{name:"AbortError"})
  await assert.rejects(capture(source.call,library,source.history,abort.signal),{name:"AbortError"})
  assert.deepEqual(inspect(),before)
})
test("bad references or conflicts, even in the last record, roll back every row and Markdown export",async()=>{
  const before=inspect()
  const extra={id:randomUUID(),study:id,created:now,body:"must not leak",refs:[]}
  assert.throws(()=>importHistory({...packet,sha256:"0".repeat(64)}))
  for(const change of [
    x=>x.notes[0].refs.push(randomUUID()),
    x=>x.notes.at(-1).refs.push(x.notes[0].id),
    x=>x.notes[0].run="hidden",
    x=>x.notes[0].body="different",
    x=>x.captions[0].summary="same revision, different text",
    x=>x.checkpoints.at(-1).body="a conflicting checkpoint",
    x=>x.checkpoints.push({study:id,at:now+10,body:"future relative to the source"}),
    x=>x.studies[0].question="other question",
    x=>x.notes.push(x.notes[0])
  ]){
    const x=structuredClone(packet.data)
    change(x)
    x.notes.push(extra)
    assert.throws(()=>importHistory(hashPacket(x)))
    assert.deepEqual(inspect(),before)
    assert.throws(()=>readFileSync(join(memories,"m-"+extra.id+".md")),{code:"ENOENT"})
  }
})
test("an older imported caption is retained once, with revisions checked",async()=>{
  const old=structuredClone(packet.data)
  old.captions[0]={...title,revision:1,summary:"早期判断。"}
  importHistory(hashPacket(old))
  assert.equal(inspect().local.priorCaptions,1)
  const before=inspect()
  importHistory(hashPacket(old))
  old.captions[0].summary="冲突。"
  assert.throws(()=>importHistory(hashPacket(old)))
  assert.deepEqual(inspect(),before)
})
test("check is local, both and push never upload, and pull needs an explicit source",async()=>{
  const before=inspect()
  for(const mode of ["check","both","push"]){
    const out=await local("sync",{mode})
    assert(out.localOnly&&out.offline&&!out.cloudCompared)
    assert.equal(!!out.disabled,mode!=="check")
  }
  await assert.rejects(local("sync",{mode:"pull"}),/没有绑定/)
  assert.deepEqual(inspect(),before)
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

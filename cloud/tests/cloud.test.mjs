import assert from "node:assert/strict"
import {test} from "node:test"
import {readFileSync,readdirSync} from "node:fs"
import {DatabaseSync} from "node:sqlite"
import {createWorker} from "../worker/index.mjs"

function fixture(t,{legacyData=false}={}){
  const raw=new DatabaseSync(":memory:")
  t.after(()=>raw.close())
  const dir=new URL("../migrations/",import.meta.url)
  const migrations=readdirSync(dir).filter(n=>n.endsWith(".sql")).sort()
  for(const n of migrations){
    raw.exec(readFileSync(new URL(n,dir),"utf8"))
    if(legacyData&&n.startsWith("0000"))raw.exec(
      "INSERT INTO studies(owner,id,question,run,updated) VALUES('owner-A','11111111-0000-0000-0000-000000000001','legacy question','11111111-0000-0000-0000-000000000002',7); "+
      "INSERT INTO notes(id,owner,study,body,created,refs) VALUES('11111111-0000-0000-0000-000000000003','owner-A','11111111-0000-0000-0000-000000000001','legacy text',7,'[]');"
    )
  }
  let injectNoteFailure=false
  const DB={
    prepare(sql){
      const statement=raw.prepare(sql)
      function bind(args){
        return {bind:(...a)=>bind(a),first:()=>statement.get(...args),all:()=>({results:statement.all(...args)}),
          run:()=>({meta:statement.run(...args)}),statement,args,sql}
      }
      return bind([])
    },
    batch(stmts){
      raw.exec("BEGIN")
      try{
        const output=stmts.map(({statement,args,sql})=>{
          if(injectNoteFailure&&sql.startsWith("INSERT INTO notes(")){
            injectNoteFailure=false
            throw Error("synthetic note write failure")
          }
          if(statement.columns().length)return {results:statement.all(...args)}
          return {meta:statement.run(...args)}
        })
        raw.exec("COMMIT")
        return output
      }catch(e){raw.exec("ROLLBACK");throw e}
    }
  }
  const auth=principal=>createWorker({authenticate:()=>principal})
  const send=(w,b)=>w.fetch(new Request("https://fixture.invalid/mcp",{
    method:"POST",body:JSON.stringify({jsonrpc:"2.0",id:1,...b})
  }),{DB})
  async function rpc(w,method,params){
    const response=await send(w,{method,params})
    assert.equal(response.headers.get("Cache-Control"),"no-store")
    return (await response.json()).result
  }
  const a=auth("owner-A"),b=auth("owner-B")
  async function call(name,args={},w=a,fail=false){
    const r=await rpc(w,"tools/call",{name:"dream_"+name,arguments:args})
    assert.equal(r.isError,fail,r.content[0].text)
    return fail?r.content[0].text:JSON.parse(r.content[0].text)
  }
  const bad=(n,args,w)=>call(n,args,w,true)
  return {raw,call,bad,rpc,a,b,anonymous:createWorker(),failNextNote:()=>{injectNoteFailure=true}}
}

test("inert without a verifier; both existing handshake paths are independently tested",async t=>{
  const {rpc,a,bad,anonymous}=fixture(t)
  await bad("start",{question:"won't store"},anonymous)
  await bad("status",{},anonymous)
  const listed=await rpc(a,"tools/list")
  assert.equal(listed.tools.length,6)
  const discover=await rpc(a,"server/discover")
  assert.deepEqual(discover.supportedVersions,["2026-07-28"])
  for(const v of ["2025-03-26","2025-06-18","2025-11-25"]){
    const negotiated=await rpc(a,"initialize",{protocolVersion:v})
    assert.equal(negotiated.protocolVersion,v)
  }
})

test("same-owner cross-study pointers resolve to the actual target without weakening ownership",async t=>{
  const {call,bad,b}=fixture(t)
  const left=await call("start",{question:"source"}), right=await call("start",{question:"target"})
  const n=await call("note",{study:left.id,run:left.run,text:"source paragraph"})
  const ref=await call("note",{study:right.id,run:right.run,text:"follow-up",refs:[n.id,n.id]})
  const legacy=await call("memory",{study:right.id,note:ref.id})
  assert(!Object.hasOwn(legacy,"links"))
  const linked=await call("memory",{study:right.id,note:ref.id,includeLinks:true})
  assert.deepEqual(linked.refs,[n.id])
  assert.deepEqual(linked.links,[{study:left.id,note:n.id}])
  const real=await call("memory",linked.links[0])
  assert.equal(real.body,"source paragraph")
  assert.deepEqual((await call("memory",{study:right.id,includeLinks:true})).items[0].links,linked.links)
  await bad("memory",linked.links[0],b)
  await bad("start",{resume:left.id},b)
  await bad("stop",{study:left.id},b)
  const other=await call("start",{question:"other owner"},b)
  await bad("note",{study:other.id,run:other.run,text:"not associated",refs:[n.id]},b)
  assert.deepEqual((await call("memory",{study:other.id},b)).items,[])
})

test("immutable note paging neither repeats nor drops original notes after append",async t=>{
  const {call,bad}=fixture(t)
  const s=await call("start"),other=await call("start")
  const ctx={study:s.id,run:s.run}
  const original=[]
  for(let i=0;i<21;i++)original.push((await call("note",{...ctx,text:"fixture-"+i})).id)
  const page=await call("memory",{study:s.id,cursorVersion:1})
  assert.equal(page.items.length,20)
  assert.match(page.next,/^n1:/)
  await call("note",{...ctx,text:"newer item"})
  const end=await call("memory",{study:s.id,cursorVersion:1,pageToken:page.next})
  assert.equal(end.next,null)
  assert.deepEqual([...page.items,...end.items].map(row=>row.id),original.reverse())
  await bad("memory",{study:other.id,cursorVersion:1,pageToken:page.next})
  const old=await call("memory",{study:s.id,cursor:1})
  assert.equal(old.next,21)
})

test("a changed study ordering requires a restart; another user's writes do not invalidate",async t=>{
  const {call,bad,b}=fixture(t)
  const ids=[]
  for(let i=0;i<21;i++)ids.push((await call("start",{question:"fixture-"+i})).id)
  const p=await call("status",{cursorVersion:1})
  assert.equal(p.items.length,20)
  await call("start",{question:"independent owner"},b)
  const end=await call("status",{cursorVersion:1,pageToken:p.next})
  assert.equal(end.items.length,1)
  const hidden=ids.find(id=>!p.items.some(x=>x.id===id))
  assert.equal(end.items[0].id,hidden)
  await call("start",{resume:hidden})
  assert.match(await bad("status",{cursorVersion:1,pageToken:p.next}),/page token is no longer valid/)
  const newFirst=await call("status",{cursorVersion:1})
  const nowEnd=await call("status",{cursorVersion:1,pageToken:newFirst.next})
  assert.equal(new Set([...newFirst.items,...nowEnd.items].map(x=>x.id)).size,21)
})

test("new, resume, note, checkpoint and stop all preserve one response per operation",async t=>{
  const {call,bad,b}=fixture(t)
  const start={question:"fixture",operation:"new.1"}
  const [i,j]=await Promise.all([call("start",start),call("start",start)])
  assert.deepEqual(i,j)
  assert.equal((await call("status")).items.length,1)
  assert.match(await bad("start",{...start,question:"other question"}),/operation ID was already used/)
  const other=await call("start",start,b)
  assert.notEqual(i.id,other.id)
  const note={study:i.id,run:i.run,text:"same wording",operation:"write.1"}
  const [n,m]=await Promise.all([call("note",note),call("note",note)])
  assert.deepEqual(n,m)
  assert.match(await bad("note",{...note,text:"edited"}),/operation ID was already used/)
  assert.notEqual((await call("note",{...note,operation:"write.2"})).id,n.id)
  const fix={study:i.id,run:i.run,checkpoint:"A",operation:"mark.1"}
  const first=await call("checkpoint",fix)
  await call("checkpoint",{...fix,checkpoint:"B",operation:"mark.2"})
  assert.deepEqual(await call("checkpoint",fix),first)
  assert.equal((await call("status",{study:i.id})).checkpoint,"B")
  const resume={resume:i.id,operation:"resume.1"}
  const r=await call("start",resume)
  assert.notEqual(r.run,i.run)
  assert.deepEqual(await call("start",resume),r)
  await bad("note",{...note,operation:"write.3"})
  const stop={study:i.id,run:r.run,operation:"stop.1"}
  const stopped=await call("stop",stop)
  assert.equal(stopped.paused,1)
  assert.deepEqual(await call("stop",stop),stopped)
  await bad("checkpoint",{...fix,run:r.run,operation:"mark.3"})
  assert.deepEqual(await call("note",note),n)
  assert.equal((await call("memory",{study:i.id})).items.length,2)
})

test("legacy database and no-operation clients remain readable; taking over and explicit stop invalidate old runs",async t=>{
  const {call,bad}=fixture(t,{legacyData:true})
  const list=await call("status",{cursor:0})
  assert.equal(list.items.length,1)
  const key=list.items[0].id
  assert.equal((await call("memory",{study:key,cursor:0})).items[0].body,"legacy text")
  const replacement=await call("start",{resume:key})
  assert.notEqual(replacement.run,"11111111-0000-0000-0000-000000000002")
  const saved=await call("note",{study:key,run:replacement.run,text:"new legacy-interface note"})
  assert(saved.id)
  assert.equal((await call("stop",{study:key})).paused,1)
  await bad("note",{study:key,run:replacement.run,text:"late"})
  assert.equal((await call("memory",{study:key})).items.length,2)
})

// Both client shapes actually go through JSON-RPC, tool validation, owner routing and SQLite.
async function sdkMock(rpc,worker,{negotiate=true,oldServerSchema=false}={}){
  const advertised=await rpc(worker,"tools/list")
  const names=new Map(advertised.tools.map(t=>[t.name,t.inputSchema.properties]))
  const wire=[]
  async function read(name,{study,next}={}){
    const method="dream_"+name
    const schema=oldServerSchema?{cursor:{type:"integer"},study:{type:"string"}}:names.get(method)
    assert.equal(schema.cursor.type,"integer")
    const stable=negotiate&&schema.cursorVersion?.enum?.includes(1)&&schema.pageToken?.type==="string"
    const args=study?{study}:{}
    if(stable)args.cursorVersion=1
    if(next!==undefined){
      assert.equal(typeof next,stable?"string":"number")
      args[stable?"pageToken":"cursor"]=next
    }
    wire.push({method,args})
    const result=await rpc(worker,"tools/call",{name:method,arguments:args})
    assert(!result.isError,result.content[0].text)
    const resultValue=JSON.parse(result.content[0].text)
    assert(resultValue.next===null||(stable?typeof resultValue.next==="string":Number.isSafeInteger(resultValue.next)))
    return resultValue
  }
  return {read,wire}
}

test("legacy integer SDK and versioned SDK both page via MCP; fallback never sends new fields",async t=>{
  const {rpc,a,bad,call}=fixture(t)
  const ownerItems=[]
  for(let i=0;i<21;i++)ownerItems.push(await call("start",{question:"typed-sdk-"+i}))
  const subject=ownerItems[0]
  for(let i=0;i<21;i++)await call("note",{study:subject.id,run:subject.run,text:"typed-note-"+i})
  const strict=await sdkMock(rpc,a,{negotiate:false})
  const modern=await sdkMock(rpc,a)
  const fallback=await sdkMock(rpc,a,{oldServerSchema:true})
  const legacyFirst=await strict.read("status"),modernFirst=await modern.read("status")
  assert.equal(legacyFirst.next,20)
  assert.match(modernFirst.next,/^s1:/)
  assert.deepEqual(legacyFirst.items,modernFirst.items)
  const legacyEnd=await strict.read("status",{next:legacyFirst.next})
  const modernEnd=await modern.read("status",{next:modernFirst.next})
  assert.deepEqual(legacyEnd,modernEnd)
  assert.deepEqual(strict.wire[1].args,{cursor:20})
  assert.deepEqual(modern.wire[1].args,{cursorVersion:1,pageToken:modernFirst.next})
  const oldMemory=await strict.read("memory",{study:subject.id})
  const modernMemory=await modern.read("memory",{study:subject.id})
  assert.equal(oldMemory.next,20)
  assert.match(modernMemory.next,/^n1:/)
  assert.deepEqual(oldMemory.items,modernMemory.items)
  assert.deepEqual(await strict.read("memory",{study:subject.id,next:oldMemory.next}),
    await modern.read("memory",{study:subject.id,next:modernMemory.next}))
  const oldFallback=await fallback.read("status")
  await fallback.read("status",{next:oldFallback.next})
  assert.deepEqual(fallback.wire.map(x=>x.args),[{}, {cursor:20}])
  assert.match(await bad("status",{pageToken:modernFirst.next}),/Do not mix the two/)
  assert.match(await bad("status",{cursorVersion:1,cursor:20}),/Do not mix the two/)
  await bad("status",{cursor:modernFirst.next})
  await bad("status",{cursorVersion:2})
  await bad("status",{cursorVersion:1,pageToken:modernMemory.next})
})

test("no new size cap for existing legacy payloads: 65,537 characters and 101 refs",async t=>{
  const {call}=fixture(t)
  const text="\u5b57".repeat(65537)
  const s=await call("start",{question:text})
  assert.equal(s.question,text)
  const context={study:s.id,run:s.run}
  const refs=[]
  for(let i=0;i<101;i++)refs.push((await call("note",{...context,text:"ref-"+i})).id)
  const n=await call("note",{...context,text,refs})
  const legacy=await call("memory",{study:s.id,note:n.id})
  assert.equal(legacy.body,text)
  assert.deepEqual(legacy.refs,refs)
  assert(!Object.hasOwn(legacy,"links"))
  const links=await call("memory",{study:s.id,note:n.id,includeLinks:true})
  assert.deepEqual(links.links,refs.map(note=>({study:s.id,note})))
  const mark=await call("checkpoint",{...context,checkpoint:text})
  assert.equal(mark.checkpoint,text)
})

test("injected failure after receipt reservation rolls back both receipt and data; one retry writes once",async t=>{
  const {raw,call,bad,failNextNote}=fixture(t)
  const s=await call("start")
  const counts=()=>[
    raw.prepare("SELECT COUNT(*) AS n FROM operation_receipts").get().n,
    raw.prepare("SELECT COUNT(*) AS n FROM notes").get().n,
    raw.prepare("SELECT rev FROM study_revisions WHERE owner='owner-A'").get().rev
  ]
  const before=counts(),note={study:s.id,run:s.run,text:"rollback-fixture",operation:"retry-once"}
  failNextNote()
  assert.match(await bad("note",note),/Cloud storage is temporarily unavailable/)
  assert.deepEqual(counts(),before)
  const added=await call("note",note)
  assert.deepEqual(await call("note",note),added)
  assert.deepEqual(counts(),before.map(n=>n+1))
})

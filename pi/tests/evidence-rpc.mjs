import assert from "node:assert/strict"
import {join} from "node:path"
import {readFileSync,readdirSync,writeFileSync,existsSync} from "node:fs"
import {createHash} from "node:crypto"
import {rig,messageText} from "./pi.mjs"
const [extension,cli]=process.argv.slice(2)
assert(extension&&cli)
let allow=true,queue=[],calls=0,confirms=0
const t=await rig({extension,cli,respond,ui(e){
  assert.equal(e.method,"confirm")
  assert.match(e.message,/Invalid citations get one repair attempt/)
  confirms++
  return allow
}})
const gapText="# Synthetic archive formula\nKeep the same object. \\(K \\not\\subseteq I\\), and check x ≠ y.\n"
const mathText="# Kernel and image\n\\(f:\\mathbb{R}\\to\\mathbb{R}\\); a linear functional vanishes at zero.\n"
const gapPath=join(t.gap,"archive-fixture.md"),mathPath=join(t.vault,"linear-functional.md")
const SHA=text=>createHash("sha256").update(text).digest("hex")
const plan={target:"Verify the kernel and image of the same object without new assumptions.",query:"kernel image linear functional"}
const draft={route:"Consider only the linear functional on the original object.",argument:"Fix x ≠ y; whether the function values differ still needs computation.",obstacle:"The general case remains unresolved."}
const advance={test:"Recalculate the boundary. A value at one point does not establish the general claim.",verdict:"advance",delta:"A necessary condition at the zero vector.",next:"kernel image linear functional"}
const candidate={...advance,verdict:"candidate"}
const blocked={...advance,verdict:"blocked",delta:"None"}
const quota={mockHttp:429,code:"insufficient_quota"}
const retry={mockHttp:503,code:"server_is_overloaded"}
const badId="TESTNONID-MUST-NOT-PERSIST"
const bad={...draft,citations:[{id:badId}]}
const fresh="/dream [archive] Check the kernel and image."
function latest(){
 const root=join(t.agent,"sweetdream-study")
 const dir=join(root,readdirSync(root)[0])
 const path=join(dir,readdirSync(dir).sort().at(-1))
 const file=join(path,"state.json")
 const raw=readFileSync(file,"utf8")
 assert(!raw.includes(badId))
 return {path,file,raw,s:JSON.parse(raw)}
}
const all=x=>[...new Set(x.passages.map(p=>p.kind))].map(k=>({id:x.passages.find(p=>p.kind===k).id}))
const valid=x=>({...draft,citations:all(x)})
const fix=x=>({citations:all(x)})
const stage=x=>x.catalog?"plan":x.citationDraft?"repair":x.attempt?"audit":x.query?"attempt":"unknown"
function respond(body){
  const x=JSON.parse(messageText(body.messages.at(-1)))
  const [want,action]=queue.shift()??[]
  assert.equal(stage(x),want,JSON.stringify({wanted:want,got:stage(x),calls}))
  calls++
  assert.equal(latest().s.calls,calls)
  assert(!JSON.stringify(body).includes(t.root))
  assert(!body.tools?.length)
  if(x.previous)assert(!("citations" in x.previous))
  if(x.passages){
    assert(x.sources.every(s=>!s.text))
    for(const p of x.passages){
      const raw=p.kind==="gap"?gapText:mathText
      assert.equal(raw.slice(p.offset,p.offset+p.quote.length),p.quote)
    }
  }
  if(want==="repair"){
    const s=latest().s
    assert.equal(s.pending,undefined)
    assert.deepEqual(s.citationPending.body,x.citationDraft)
    assert(!JSON.stringify(x).includes(badId))
  }
  if(want==="audit"){
    const s=latest().s
    assert(s.pending)
    assert.equal(s.citationPending,undefined)
    assert.deepEqual(x.attempt,s.pending.attempt)
     for(const c of x.attempt.citations)assert(x.sources.find(d=>d.id===c.id).text.includes(c.quote))
  }
  return typeof action==="function"?action(x,messageText(body.messages[0])):action
}
async function run(rpc,command,steps){
  calls=0;queue=[...steps]
  const n=confirms
  const result=await rpc("prompt",command)
  assert.equal(queue.length,0,command+"\n"+result.ui)
  assert.equal(confirms,n+1)
  assert.equal(calls,steps.length)
  return result.ui
}
try{
 writeFileSync(mathPath,mathText)
 writeFileSync(gapPath,gapText)
 await t.session(t.project,async rpc=>{
   allow=false
   await run(rpc,fresh,[])
   assert(!existsSync(join(t.agent,"sweetdream-study")))
   allow=true
   let firstIds=[]
   const text=await run(rpc,fresh,[
     ["plan",plan],["attempt",x=>{firstIds=x.passages.map(p=>p.id);return bad}],
     ["repair",x=>{assert.equal(x.issue,"selector");assert.deepEqual(x.citationDraft,draft);return fix(x)}],
     ["audit",x=>{assert.equal(x.attempt.argument,draft.argument);return candidate}],
     ["attempt",(x,sys)=>{
       assert.match(sys,/There is a candidate, not an accepted proof/)
       assert(!firstIds.some(id=>JSON.stringify(x).includes(id)))
       assert.equal(x.previous.argument,draft.argument)
       assert.equal(x.lastAudit,candidate.test)
       return quota
     }]
   ])
   assert.match(text,/balance or hard quota/)
   const {s}=latest()
   assert.equal(s.rounds.length,1);assert.equal(s.routeIndex,1);assert.equal(s.calls,5)
   const r=s.rounds[0],gc=r.attempt.citations.find(c=>c.id.startsWith("gap-"))
   assert(gc.quote.includes("\\not\\subseteq")&&gc.quote.includes("≠"))
   assert.equal(r.refs.find(ref=>ref.id===gc.id).hash,SHA(gapText))
   assert.equal(gc.from,1)
   console.log("Passed: denial sends nothing; exact evidence, one citation repair, unchanged argument, candidate review, and stop on hard quota.")
   await run(rpc,"/dream resume",[
     ["attempt",x=>({...draft,citations:all(x).filter(c=>x.passages.find(p=>p.id===c.id).kind==="math")})],
     ["repair",x=>{assert.equal(x.issue,"missing_gap");return quota}]
   ])
   assert(latest().s.citationPending&&latest().s.rounds.length===1)
 })
 await t.session(t.project,async rpc=>{
   const r=await run(rpc,"/dream resume",[["repair",fix],["audit",quota]])
   assert.match(r,/balance or hard quota/)
   assert(latest().s.pending&&!latest().s.citationPending)
   await run(rpc,"/dream resume",[["audit",advance],["attempt",quota]])
   assert.equal(latest().s.rounds.length,2)
   console.log("Passed: a new process starts at citation repair; a review interrupted and resumed does not rerun the derivation.")
   await run(rpc,fresh,[["plan",plan],["attempt",valid],["audit",quota]])
   const {file,s}=latest()
   // Replay the exact schema before evidence-v1: old pending, no new fields.
   delete s.pending.seal
   s.pending.attempt.citations=s.pending.attempt.citations.map(({id,quote})=>({id,quote}))
   writeFileSync(file,JSON.stringify(s))
   writeFileSync(mathPath,mathText+"Change the original source.\n")
   const changed=await run(rpc,"/dream resume",[])
   assert.match(changed,/source or research scope changed/)
   assert(latest().s.pending)
   writeFileSync(mathPath,mathText)
   await run(rpc,"/dream resume",[["audit",advance],["attempt",quota]])
   assert.equal(latest().s.rounds.length,1)
   console.log("Passed: if the source of a pending draft changes, resume sends nothing; restoring the source resumes review.")
   const old=latest()
   const legacy={question:old.s.question,math:old.s.math,gap:old.s.gap,engine:old.s.engine,model:old.s.model,
     calls:9,status:"The citation does not match this round's excerpts.",plan:old.s.plan,rounds:Array.from({length:19},(_,i)=>{
       const r=structuredClone(old.s.rounds[0])
       r.attempt.argument="Reviewed synthetic claim "+(i+1)
       r.attempt.citations=r.attempt.citations.map(({id,quote})=>({id,quote}))
       r.audit.delta="Synthetic step "+(i+1)
       return r
     })}
   writeFileSync(old.file,JSON.stringify(legacy))
   await run(rpc,"/dream resume",[
     ["attempt",x=>{
        assert.equal(x.previous.argument,legacy.rounds.at(-1).attempt.argument)
        assert.equal(x.history.length,5)
        return {...valid(x),argument:"Consider only x² and $a$."}
     }],["audit",{...advance,delta:"Result about x²"}],
     ["attempt",x=>({...valid(x),argument:"Consider only x2 and $a$."})],["audit",{...advance,delta:"Result about x2"}],
     ["attempt",x=>({...valid(x),argument:"Consider only x2 and a."})],["audit",{...advance,delta:"Different result with the dollar delimiters removed"}],
     ["attempt",quota]
   ])
   const recovered=latest().s
   assert.equal(recovered.rounds.length,22)
   assert.deepEqual(recovered.rounds.slice(0,19),legacy.rounds)
   assert(recovered.rounds.slice(19).every(r=>r.progress))
   console.log("Passed: all 19 rounds of the old checkpoint are preserved; the first request is for round 20; x²/x2 and $a$/a remain distinct.")
   await run(rpc,fresh,[
     ["plan",plan],["attempt",bad],["repair",{citations:[{id:badId}]}],
     ["attempt",(x,sys)=>{assert.match(sys,/Try a different approach/);assert(!x.previous);return valid(x)}],
     ["audit",blocked],["attempt",valid],["audit",blocked],["attempt",quota]
   ])
   const a=latest()
   assert.equal(a.s.rounds.length,2);assert.equal(a.s.routeIndex,2)
   assert.equal(a.s.unverifiedCount,1);assert.equal(a.s.unverified.length,1)
   const side=readFileSync(join(a.path,"unverified-"+a.s.unverified[0].seal+".json"),"utf8")
   assert(!side.includes(badId))
   assert.deepEqual(JSON.parse(side).body,draft)
   assert.equal(JSON.parse(side).verified,false)
   console.log("Passed: unsuccessful citation repair archives the unverified draft and changes the approach; two rounds without progress change it again without counting a draft as reviewed.")
   const unsafe=await run(rpc,fresh,[["plan",plan],["attempt",{...draft,argument:"token: "+badId,citations:[]}]])
   assert.match(unsafe,/not saved to the draft/)
   assert(!latest().s.citationPending)
   await run(rpc,fresh,[["plan",plan],["attempt",valid],["audit",retry],["audit",candidate],["attempt",quota]])
   assert.equal(latest().s.calls,5)
   const guarded=await run(rpc,fresh,[["plan",plan],["attempt",bad],["repair",()=>{
     setTimeout(()=>writeFileSync(gapPath,gapText+"The source changed.\n"),100);return retry
   }]])
   assert.match(guarded,/Current materials or a source/)
   assert.equal(latest().s.calls,3);assert(latest().s.citationPending)
   writeFileSync(gapPath,gapText)
   console.log("Passed: no sensitive draft was written; HTTP 503 retries counted individually; changed sources prevented retry during backoff.")
 })
}finally{t.close()}

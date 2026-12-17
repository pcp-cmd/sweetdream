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
  assert.match(e.message,/补引一次/)
  confirms++
  return allow
}})
const gapText="# 专题库合成公式\n同一对象不可替换。\\(K \\not\\subseteq I\\)，并检查 x ≠ y。\n"
const mathText="# 核与像\n\\(f:\\mathbb{R}\\to\\mathbb{R}\\)；线性泛函在零点的取值为零。\n"
const gapPath=join(t.gap,"archive-fixture.md"),mathPath=join(t.vault,"线性泛函.md")
const SHA=text=>createHash("sha256").update(text).digest("hex")
const plan={target:"验证同一对象的核与像，不添加新假设。",query:"核与像 线性泛函"}
const draft={route:"只考察原对象上的线性泛函。",argument:"固定 x ≠ y，取值不同仍有待逐项计算。",obstacle:"缺少一般情形的统一性。"}
const advance={test:"复算边界，单点取值不足以推出一般结论。",verdict:"advance",delta:"零向量的必要条件。",next:"核与像 线性泛函"}
const candidate={...advance,verdict:"candidate"}
const blocked={...advance,verdict:"blocked",delta:"无"}
const quota={mockHttp:429,code:"insufficient_quota"}
const retry={mockHttp:503,code:"server_is_overloaded"}
const badId="TESTNONID-MUST-NOT-PERSIST"
const bad={...draft,citations:[{id:badId}]}
const fresh="/dream 【联查】 核对核与像。"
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
       assert.match(sys,/已有候选/)
       assert(!firstIds.some(id=>JSON.stringify(x).includes(id)))
       assert.equal(x.previous.argument,draft.argument)
       assert.equal(x.lastAudit,candidate.test)
       return quota
     }]
   ])
   assert.match(text,/余额或硬额度/)
   const {s}=latest()
   assert.equal(s.rounds.length,1);assert.equal(s.routeIndex,1);assert.equal(s.calls,5)
   const r=s.rounds[0],gc=r.attempt.citations.find(c=>c.id.startsWith("gap-"))
   assert(gc.quote.includes("\\not\\subseteq")&&gc.quote.includes("≠"))
   assert.equal(r.refs.find(ref=>ref.id===gc.id).hash,SHA(gapText))
   assert.equal(gc.from,1)
   console.log("通过：拒绝零发送；原文精确取证、一次补引、保留正文、候选转复核、硬额度停止。")
   await run(rpc,"/dream resume",[
     ["attempt",x=>({...draft,citations:all(x).filter(c=>x.passages.find(p=>p.id===c.id).kind==="math")})],
     ["repair",x=>{assert.equal(x.issue,"missing_gap");return quota}]
   ])
   assert(latest().s.citationPending&&latest().s.rounds.length===1)
 })
 await t.session(t.project,async rpc=>{
   const r=await run(rpc,"/dream resume",[["repair",fix],["audit",quota]])
   assert.match(r,/余额/)
   assert(latest().s.pending&&!latest().s.citationPending)
   await run(rpc,"/dream resume",[["audit",advance],["attempt",quota]])
   assert.equal(latest().s.rounds.length,2)
   console.log("通过：新进程第一步仅补引；反查中断后第一步只反查，不重算试证。")
   await run(rpc,fresh,[["plan",plan],["attempt",valid],["audit",quota]])
   const {file,s}=latest()
   // Replay the exact schema before evidence-v1: old pending, no new fields.
   delete s.pending.seal
   s.pending.attempt.citations=s.pending.attempt.citations.map(({id,quote})=>({id,quote}))
   writeFileSync(file,JSON.stringify(s))
   writeFileSync(mathPath,mathText+"改变原文。\n")
   const changed=await run(rpc,"/dream resume",[])
   assert.match(changed,/原件或研究范围已改变/)
   assert(latest().s.pending)
   writeFileSync(mathPath,mathText)
   await run(rpc,"/dream resume",[["audit",advance],["attempt",quota]])
   assert.equal(latest().s.rounds.length,1)
   console.log("通过：旧 pending 原文变动拒绝零请求，恢复原文后直接反查。")
   const old=latest()
   const legacy={question:old.s.question,math:old.s.math,gap:old.s.gap,engine:old.s.engine,model:old.s.model,
     calls:9,status:"引文与本轮摘录不符。",plan:old.s.plan,rounds:Array.from({length:19},(_,i)=>{
       const r=structuredClone(old.s.rounds[0])
       r.attempt.argument="第 "+(i+1)+" 个已核查的合成数学命题"
       r.attempt.citations=r.attempt.citations.map(({id,quote})=>({id,quote}))
       r.audit.delta="合成步骤 "+(i+1)
       return r
     })}
   writeFileSync(old.file,JSON.stringify(legacy))
   await run(rpc,"/dream resume",[
     ["attempt",x=>{
        assert.equal(x.previous.argument,legacy.rounds.at(-1).attempt.argument)
        assert.equal(x.history.length,5)
        return {...valid(x),argument:"只讨论 x² 和 $a$。"}
     }],["audit",{...advance,delta:"得到 x² 的陈述"}],
     ["attempt",x=>({...valid(x),argument:"只讨论 x2 和 $a$。"})],["audit",{...advance,delta:"得到 x2 的陈述"}],
     ["attempt",x=>({...valid(x),argument:"只讨论 x2 和 a。"})],["audit",{...advance,delta:"删去 $ 的另一陈述"}],
     ["attempt",quota]
   ])
   const recovered=latest().s
   assert.equal(recovered.rounds.length,22)
   assert.deepEqual(recovered.rounds.slice(0,19),legacy.rounds)
   assert(recovered.rounds.slice(19).every(r=>r.progress))
   console.log("通过：旧结构 19 轮原样恢复，首请求直达第 20 轮；x²/x2、$a$/a 不误判重复。")
   await run(rpc,fresh,[
     ["plan",plan],["attempt",bad],["repair",{citations:[{id:badId}]}],
     ["attempt",(x,sys)=>{assert.match(sys,/换独立角度/);assert(!x.previous);return valid(x)}],
     ["audit",blocked],["attempt",valid],["audit",blocked],["attempt",quota]
   ])
   const a=latest()
   assert.equal(a.s.rounds.length,2);assert.equal(a.s.routeIndex,2)
   assert.equal(a.s.unverifiedCount,1);assert.equal(a.s.unverified.length,1)
   const side=readFileSync(join(a.path,"unverified-"+a.s.unverified[0].seal+".json"),"utf8")
   assert(!side.includes(badId))
   assert.deepEqual(JSON.parse(side).body,draft)
   assert.equal(JSON.parse(side).verified,false)
   console.log("通过：补引失败只写未核旁账，换路线；两轮无进展再换路，未算额外已审轮。")
   const unsafe=await run(rpc,fresh,[["plan",plan],["attempt",{...draft,argument:"token: "+badId,citations:[]}]])
   assert.match(unsafe,/未写入草稿/)
   assert(!latest().s.citationPending)
   await run(rpc,fresh,[["plan",plan],["attempt",valid],["audit",retry],["audit",candidate],["attempt",quota]])
   assert.equal(latest().s.calls,5)
   const guarded=await run(rpc,fresh,[["plan",plan],["attempt",bad],["repair",()=>{
     setTimeout(()=>writeFileSync(gapPath,gapText+"来源变化。\n"),100);return retry
   }]])
   assert.match(guarded,/原文件已变化/)
   assert.equal(latest().s.calls,3);assert(latest().s.citationPending)
   writeFileSync(gapPath,gapText)
   console.log("通过：敏感正文不入盘，503 重发逐次计数，退避期间原文变化不重发。")
 })
}finally{t.close()}

import assert from "node:assert/strict"
import {registerHooks} from "node:module"
import {mkdtempSync,mkdirSync,readFileSync,readdirSync,writeFileSync,rmSync,realpathSync} from "node:fs"
import {join} from "node:path"
import {tmpdir} from "node:os"
import {test} from "node:test"
import {canonicalMath} from "../continuity.ts"

registerHooks({resolve(specifier,context,next){
  return specifier==="@earendil-works/pi-coding-agent"
    ?{url:"data:text/javascript,export const getAgentDir=()=>process.env.PI_CODING_AGENT_DIR",shortCircuit:true}
    :next(specifier,context)
}})
const {default: sweetdream}=await import("../sweetdream.ts")
const plan={target:"核对有限集合的基数和单射",query:"有限集合 单射"}
const draft={route:"只比较有限集合的像。",argument:"先取映射的像，再比较两个集合的基数。",obstacle:"还需检查无限集合条件。"}
const candidate={verdict:"candidate",test:"核验有限集合结论后，还需尝试构造一个无限情形反例。",delta:"有限集合的像与目标相同。",next:plan.query}
const blocked={verdict:"blocked",test:"检查本步骤的假设。",delta:"无",next:plan.query}
const quota={stopReason:"error",errorMessage:"HTTP 429 insufficient_quota",content:[]}
const reply=value=>({stopReason:"stop",content:[{type:"text",text:JSON.stringify(value)}]})
const stages=x=>x.catalog?"plan":x.citationDraft?"repair":x.attempt?"audit":x.passages?"attempt":"unknown"
const ids=x=>[...new Set(x.passages.map(d=>d.kind))].map(kind=>({id:x.passages.find(d=>d.kind===kind).id}))
const valid=x=>({...draft,citations:ids(x)})
const bad={...draft,citations:[{id:"UNKNOWN-FIXTURE"}]}
const repair=x=>({citations:ids(x)})

function harness(t){
  const tmp=realpathSync.native(tmpdir())
  const root=mkdtempSync(join(tmp,"sweetdream-research-fixture-"))
  t.after(()=>rmSync(root,{recursive:true,force:true}))
  const [agent,cwd,math,archive]=["agent","workspace","math","archive"].map(x=>join(root,x))
  for(const d of [agent,cwd,math,archive])mkdirSync(d)
  const m=join(math,"method.md"),g=join(archive,"supplement.md")
  const source="# 有限集合\n设 A 与 B 都是有限集合。单射给出的像与 A 具有相同基数。\n比较像的基数与 B 的基数后，才能判断 B 是否等于像。\n"
  writeFileSync(m,source)
  writeFileSync(g,"# 域外合成检查\n无限集合上的单射不必是满射。例子是把自然数送到后继。\n")
  const envKeys=["PI_CODING_AGENT_DIR","SWEETDREAM_MATH_DIR","SWEETDREAM_ARCHIVE_DIR","SWEETDREAM_ARCHIVE_KEYWORDS","SWEETDREAM_GAP_DIR"]
  const initial=Object.fromEntries(envKeys.map(k=>[k,process.env[k]]))
  t.after(()=>{for(const k of envKeys){if(initial[k]===undefined)delete process.env[k];else process.env[k]=initial[k]}})
  Object.assign(process.env,{PI_CODING_AGENT_DIR:agent,SWEETDREAM_MATH_DIR:math,SWEETDREAM_ARCHIVE_DIR:archive})
  delete process.env.SWEETDREAM_ARCHIVE_KEYWORDS;delete process.env.SWEETDREAM_GAP_DIR
  let handler,approve=true,sessionId="fixture",queue=[]
  const notices=[],approvals=[],calls=[],tools=new Map(),events=new Map()
  let active=[]
  const extension={
    registerCommand(n,s){assert.equal(n,"dream");handler=s.handler},
    registerTool(s){tools.set(s.name,s);active.push(s.name)},
    getActiveTools(){return active},setActiveTools(list){active=list},
    getThinkingLevel(){return "off"},on(n,fn){const previous=events.get(n);events.set(n,(...args)=>{previous?.(...args);return fn(...args)})}
  }
  const ctx={
    cwd,mode:"rpc",hasUI:true,isIdle:()=>true,model:{id:"fixture",provider:"fixture",baseUrl:"http://127.0.0.1:1",api:"openai-responses",maxTokens:5432},
    sessionManager:{getSessionId:()=>sessionId},
    modelRegistry:{streamSimple(model,payload,opts){
      assert.equal(model,ctx.model)
      assert.equal(opts.maxTokens,5432)
      assert.equal(opts.timeoutMs,undefined)
      const [stage,action]=queue.shift()??[]
      const x=JSON.parse(payload.messages[0].content[0].text)
      assert.equal(stages(x),stage)
      assert(!JSON.stringify(payload).includes(root))
      calls.push({stage,x,opts})
      return {result:async()=>{
        const value=typeof action==="function"?await action(x,payload.systemPrompt,opts.signal):action
        return value===quota?quota:reply(value)
      }}
    }},
    ui:{notify:(text,kind)=>notices.push({text,kind}),setStatus(){},confirm:async(title,details)=>{
      approvals.push({title,details})
      return approve
    }}
  }
  const reload=()=>{tools.clear();events.clear();active=[];sweetdream(extension)}
  reload()
  const run=async (command,steps=[])=>{
    const before=calls.length,n=notices.length
    queue=[...steps]
    await handler(command,ctx)
    assert.equal(queue.length,0,notices.slice(n).map(m=>m.text).join("\n"))
    assert.equal(calls.length-before,steps.length)
    return notices.slice(n).map(m=>m.text).join("\n")
  }
  const recordBase=()=>{
    const d=join(agent,"sweetdream-study")
    return join(d,readdirSync(d)[0])
  }
  const record=(id)=>{
    const dir=recordBase()
    const name=id??readdirSync(dir).filter(n=>/^\d{13}-[a-f0-9]{16}$/.test(n)).sort().at(-1)
    const file=join(dir,name,"state.json")
    return {name,file,data:JSON.parse(readFileSync(file,"utf8"))}
  }
  return {m,source,agent,recordBase,record,calls,approvals,ctx,tools,events,reload,run,
    pause:(cmd,steps)=>{queue=[...steps];return handler(cmd,ctx)},setApprove:v=>approve=v,
    endSession:()=>{events.get("session_shutdown")({});sessionId+="new"}}
}

test("rejects without sending; one citation repair preserves body; reload resumes the exact phase",async t=>{
  const h=harness(t),q="【联查】 有限集合单射如何判定满射？"
  h.setApprove(false)
  assert.match(await h.run(q),/未发送/)
  assert.equal(h.calls.length,0)
  assert.throws(()=>h.recordBase())
  h.setApprove(true)
  await h.run(q,[["plan",plan],["attempt",x=>{
    assert.deepEqual([...new Set(x.passages.map(d=>d.kind))].sort(),["gap","math"])
    assert(x.sources.every(s=>!s.text))
    return bad
  }],["repair",x=>{
    assert.deepEqual(x.citationDraft,draft)
    assert(!JSON.stringify(x).includes("UNKNOWN-FIXTURE"))
    return quota
  }]])
  assert.match(h.approvals.at(-1).details,/不设固定轮数、请求数或总时长/)
  const original=h.record()
  assert.deepEqual(original.data.citationPending.body,draft)
  assert.equal(original.data.rounds.length,0)
  h.reload()
  await h.run("resume",[["repair",repair],["audit",quota]])
  assert(h.record().data.pending)
  assert.equal(h.record().data.citationPending,undefined)
  h.reload()
  await h.run("resume",[["audit",x=>{assert.equal(x.attempt.argument,draft.argument);return candidate}],["attempt",(x,sys)=>{
    assert.match(sys,/已有候选/)
    return quota
  }]])
  assert.equal(h.record().data.rounds.length,1)
  assert.equal(h.record().data.routeIndex,1)
  assert.deepEqual(h.record(original.name).data,original.data)
})

test("cancellation sends no follow-up, retains the draft, and source changes refuse resume",async t=>{
  const h=harness(t),q="有限集合的像怎样确定？"
  let entered,late
  const waiting=new Promise(resolve=>{entered=resolve})
  const job=h.pause(q,[["plan",plan],["attempt",valid],["audit",(_x,_sys,signal)=>{
    entered(signal)
    return new Promise(resolve=>{late=resolve})
  }]])
  const signal=await waiting
  assert(h.record().data.pending)
  let locked
  signal.addEventListener("abort",()=>{locked=h.run("不应与已落盘旧任务并行",[])},{once:true})
  await h.run("cancel")
  assert(signal.aborted)
  assert.match(await locked,/已有复盘|已有 SweetDream|请先结束/)
  await job
  const checkpoint=h.record()
  assert.match(checkpoint.data.status,/已取消/)
  late(candidate)
  await new Promise(resolve=>setImmediate(resolve))
  assert.deepEqual(h.record().data,checkpoint.data)
  h.reload()
  writeFileSync(h.m,h.source+"材料更改。\n")
  assert.match(await h.run("resume"),/原件或研究范围已改变/)
  assert.deepEqual(h.record().data,checkpoint.data)
  writeFileSync(h.m,h.source)
  await h.run("resume",[["audit",candidate],["attempt",quota]])
  assert.equal(h.record().data.rounds.length,1)
})

test("cancel while the host confirmation is pending lets a new question proceed; late yes is ignored",{timeout:4000},async t=>{
  const h=harness(t)
  let entered,answer
  const observed=new Promise(resolve=>{entered=resolve})
  const delayed=new Promise(resolve=>{answer=resolve})
  const nextConfirm=h.ctx.ui.confirm
  h.ctx.ui.confirm=(_title,_text,{signal})=>{
    entered(signal)
    return delayed
  }
  const old=h.pause("还没有同意的旧问题",[])
  const oldSignal=await observed
  try{
    await h.run("cancel")
    assert(oldSignal.aborted)
    assert.throws(()=>h.recordBase())
    assert.equal(h.calls.length,0)
    h.ctx.ui.confirm=nextConfirm
    await h.run("新的有限集合问题",[["plan",plan],["attempt",quota]])
    const saved=h.record()
    assert.equal(saved.data.question,"新的有限集合问题")
    assert.equal(h.calls.length,2)
    answer(true)
    await old
    await new Promise(resolve=>setImmediate(resolve))
    assert.equal(h.calls.length,2)
    assert.deepEqual(h.record().data,saved.data)
    assert.equal(readdirSync(h.recordBase()).length,1)
  }finally{answer(false)}
})

test("an incomplete entry never silently switches topics; ignore only uncommitted hidden staging",async t=>{
  const h=harness(t)
  await h.run("有限集合",[["plan",plan],["attempt",quota]])
  const old=h.record()
  mkdirSync(join(h.recordBase(),".pending-fixture"))
  assert.match(await h.run("progress"),/有限集合/)
  mkdirSync(join(h.recordBase(),"1999999999999-0000000000001234"))
  const err=await h.run("resume")
  assert.match(err,/未自动切换/)
  assert(err.includes(old.name))
  await h.run("resume "+old.name,[["attempt",valid],["audit",blocked],["attempt",valid],["audit",blocked],["attempt",quota]])
  const names=readdirSync(h.recordBase()).filter(n=>n!=="1999999999999-0000000000001234"&&!n.startsWith(".")).sort()
  const more=h.record(names.at(-1)).data
  assert.equal(more.routeIndex,1)
  assert.equal(more.rounds.length,2)
})

test("chat lookup requires opt-in and verifies exact source, while math equality keeps notation",async t=>{
  const h=harness(t)
  assert.notEqual(canonicalMath("x²"),canonicalMath("x2"))
  assert.notEqual(canonicalMath("$a$"),canonicalMath("a"))
  assert.equal(canonicalMath(" 序列\r\n合成  "),canonicalMath("序列\n合成"))
  const lookup=h.tools.get("sweetdream_lookup"),verify=h.tools.get("sweetdream_verify")
  const run=(tool,args)=>tool.execute("fixture",args,new AbortController().signal,undefined,h.ctx)
  h.setApprove(false)
  assert((await run(lookup,{scope:"archive",query:"无限集合"})).isError)
  h.events.get("before_agent_start")({},h.ctx)
  h.setApprove(true)
  const result=await run(lookup,{scope:"archive",query:"无限集合"})
  assert(!result.isError)
  const data=JSON.parse(result.content[0].text)
  assert.equal(data.scope,"archive")
  assert(data.sources.some(s=>s.kind==="gap"))
  const s=data.sources.find(s=>s.kind==="gap")
  const good=await run(verify,{id:s.id,quote:"无限集合上的单射不必是满射。"})
  assert(JSON.parse(good.content[0].text).matched)
  await h.run("tools off")
  assert((await run(verify,{id:s.id,quote:"无限集合上的单射不必是满射。"})).isError)
  assert.equal(h.calls.length,0)
})

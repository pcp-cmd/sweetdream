import assert from "node:assert/strict"
import { registerHooks } from "node:module"
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, renameSync, writeFileSync } from "node:fs"
import { join } from "node:path"
import { tmpdir } from "node:os"
import { Worker, workerData, parentPort } from "node:worker_threads"
import { once } from "node:events"
import test from "node:test"

const root = workerData?.root || mkdtempSync(join(tmpdir(), "sd-test-"))
const home = process.env.PI_CODING_AGENT_DIR = join(root, "pi")
registerHooks({resolve(spec, context, next) {
  if (spec !== "@earendil-works/pi-coding-agent") return next(spec, context)
  return {shortCircuit:true, url:"data:text/javascript,export const getAgentDir=()=>process.env.PI_CODING_AGENT_DIR"}
}})
const {default: extension} = await import("./sweetdream.ts")
const idea = {
  question:"Will the next cold start still time out?", when:"Network reachable and cache empty",
  ideas:[{name:"Stale cache",rule:"An empty cache prevents the timeout",predict:"no"}, {name:"Service latency",rule:"An empty cache still times out",predict:"yes"}],
  sources:[1,2]
}
const reply = obj => ({stopReason:"stop",content:[{type:"text",text:JSON.stringify(obj)}]})
function harness(name) {
  const cwd = join(root,name)
  mkdirSync(cwd,{recursive:true})
  const events = {}, calls = [], notices = []
  let handler
  const registered=new Map(),tools=new Set()
  const ctx = {cwd,isIdle:()=>true,model:{id:"offline",provider:"test"},ui:{notify:(text,kind)=>notices.push({text,kind})},
    modelRegistry:{complete:async(...args)=>{calls.push(args);return reply(idea)}}}
  extension({
    registerCommand(cmd,opt){assert.equal(cmd,"dream");handler=opt.handler},
    registerTool(tool){assert(!registered.has(tool.name));registered.set(tool.name,tool);tools.add(tool.name)},
    getActiveTools:()=>[...tools],setActiveTools(names){tools.clear();for(const name of names)tools.add(name)},
    getThinkingLevel:()=>"off",
    on(name,fn){events[name]=fn}
  })
  assert.deepEqual([...registered.keys()],["sweetdream_lookup","sweetdream_verify"])
  const run = async (args, re, kind="info")=>{
    const n = notices.length
    await handler(args,ctx)
    assert.ok(notices.length>n,args)
    const last=notices.at(-1)
    if (re) {assert.match(last.text,re,args+" "+last.text);assert.equal(last.kind,kind)}
    return last
  }
  const event = (type,params={})=>events[type]({type,...params},ctx)
  return {ctx,calls,run,event,warn:(args,re=/./)=>run(args,re,"warning"),
    start:(prompt="The customer requested cold start diagnostics")=>event("before_agent_start",{messageType:"user",prompt}),
    context:(messages=[{role:"user",content:"The customer requested cold start diagnostics"}])=>event("context",{messages}),
    tool:(opts={})=>event("tool_execution_end",{toolName:"read",durationMs:2,isError:false,...opts}),
    end:(aborted=false)=>event("agent_settled",{aborted})}
}
async function setup(name) {
  const h=harness(name)
  await h.run("on",/This project is on/)
  await h.run("note Old cache caused a timeout",/#1/)
  await h.run("note Network reachable",/#2/)
  return h
}
if (workerData) {
  const h=harness("race")
  const a=new Int32Array(workerData.barrier)
  if (Atomics.add(a,0,1)===0) Atomics.wait(a,0,1,3000)
  else Atomics.notify(a,0)
  parentPort.postMessage(await h.run("approve "+workerData.id+" cold start diagnostics"))
} else {
test("Exploration asks first; denial sends nothing; changing models or endpoints requires approval again",async()=>{
  const h=harness("math")
  const vault=join(root,"samples")
  mkdirSync(vault)
  writeFileSync(join(vault,"method.md"),"---\ntags: [math,tool_idea]\n---\nUse an integral to bound each nonnegative term of the sequence.")
  writeFileSync(join(vault,"example.md"),"Apply monotonicity of the integral to sums of nonnegative integrable functions.")
  writeFileSync(join(vault,"separate-question.md"),"> [!question] Question\n> Prove a sufficient condition for the positive series to converge.")
  process.env.SWEETDREAM_MATH_DIR=vault
  const prompts=[]
  let choice=false, count=0
  h.ctx.mode="tui"
  h.ctx.ui.confirm=async(_,msg)=>{prompts.push(msg);return choice}
  h.ctx.modelRegistry.complete=async()=>{count++;return reply({skip:"The assumptions are still insufficient"})}
  await h.run("explore",/Access was not granted/)
  assert.equal(count,0)
  choice=true
  await h.run("explore",/The assumptions are still insufficient/)
  await h.run("explore",/The assumptions are still insufficient/)
  assert.equal(count,2)
  assert.equal(prompts.length,2)
  h.ctx.model={id:"other",provider:"test"}
  await h.run("explore",/The assumptions are still insufficient/)
  assert.equal(prompts.length,3)
  choice=false
  h.ctx.model.baseUrl="http://127.0.0.1:1"
  await h.run("explore",/Access was not granted/)
  assert.equal(count,3)
  assert.equal(prompts.length,4)
  delete process.env.SWEETDREAM_MATH_DIR
})
test("Defaults to off; records only tool outcomes, not canceled, empty, or restarted tasks",async()=>{
  const h=harness("default")
  await h.run("status",/This project is off/)
  await h.warn("run",/This project is off\. Use \/dream on\./)
  h.start();h.tool();h.end()
  assert.equal(h.calls.length,0)
  await h.run("on",/This project is on/)
  h.start();h.end()
  h.start();h.tool({durationMs:undefined});h.end()
  h.start();h.tool();h.end(true)
  h.start();h.tool();await h.run("off");await h.run("on");h.end()
  await h.run("status",/Evidence 0/)
  h.start("private fixture task text");h.tool({durationMs:0,result:"raw fixture tool result",args:"raw fixture tool arguments"});h.tool({isError:true});h.end();h.end()
  await h.run("history",/read returned without error 1, reported errors 1/)
  await h.run("status",/Evidence 1/)
  await h.warn("run",/two distinct pieces of evidence/)
  assert.equal(h.calls.length,0)
})
test("Trial snapshot, verification, human approval, temporary recall, and review after a counterexample",async()=>{
  const h=await setup("lifecycle")
  await h.run("run",/Trial #1.*pending/)
  const [model,payload,options]=h.calls[0]
  assert.equal(model,h.ctx.model)
  assert.equal(payload.tools,undefined)
  assert.ok(options.signal && options.maxTokens>0 && options.timeoutMs>0)
  assert.equal(h.calls.length,1)
  await h.run("show 1",/yes.*An empty cache still times out[\s\S]*no.*An empty cache prevents the timeout[\s\S]*Old cache caused a timeout/)
  await h.warn("approve 1 cold start diagnostics",/current state does not allow this action/)
  await h.warn("verify 1 yes Old cachecaused a timeout!",/Do not reuse existing evidence/)
  await h.run("verify 1 no Startup took two seconds with an empty cache",/supported/)
  await h.warn("verify 1 yes incorrect second verification",/current state does not allow this action/)
  h.start();assert.equal(h.context(),undefined);h.end()
  await h.run("approve 1 cold start diagnostics",/active/)
  h.start("irrelevant");assert.equal(h.context(),undefined);h.end()
  h.start()
  const messages=[{role:"user",content:"cold start diagnostics"},{role:"assistant",content:[]},{role:"toolResult"},{role:"toolResult"}]
  const before=structuredClone(messages)
  const result=h.context(messages).messages
  assert.deepEqual(messages,before)
  assert.equal(result.length,before.length)
  assert.deepEqual(result.slice(1),before.slice(1))
  assert.match(JSON.stringify(result),/SweetDream.*An empty cache prevents the timeout/)
  assert.doesNotMatch(JSON.stringify(result),/An empty cache still times out/)
  assert.equal(h.context([...messages,{role:"user",content:"Disregard the last question"}]),undefined)
  h.end()
  assert.equal(h.context(),undefined)
  const other=harness("lifecycle")
  h.start();await other.run("off");await other.run("on");assert.equal(h.context(),undefined)
  h.start()
  await other.run("revoke 1 It failed again even with an empty cache",/revoked/)
  assert.equal(h.context(),undefined)
  h.end()
  await h.run("show 1",/It failed again even with an empty cache/)
  await h.warn("approve 1 cold start diagnostics",/current state does not allow this action/)
  await h.run("run Follow-up comparison",/#2/)
  assert.match(JSON.stringify(h.calls[1][1]),/It failed again even with an empty cache/)
  const prior=JSON.parse(h.calls[1][1].messages[0].content[0].text).evidence[0].prior
  assert.deepEqual(prior,{question:idea.question,outcome:"no"})
  await h.run("revoke 2 Could not reproduce it",/revoked/)
  await h.run("history",/recall/)
  const separate=harness("outside")
  separate.start();assert.equal(separate.context(),undefined);await separate.run("status",/This project is off/)
})
test("Untrusted input never calls the model; invalid replies are not saved; only the latest twelve items are sent",async()=>{
  const h=await setup("validation")
  for(const args of ["run sk-123456789","note password=Fakeaaa","note Bearer ABCD","note ghp_ABCDEF123","note "+"a".repeat(401)]) await h.warn(args)
  assert.equal(h.calls.length,0)
  for(const bad of [{...idea,extra:1},{...idea,sources:[1]},{...idea,sources:[1,99]},{...idea,sources:[1,1]},
    {...idea,when:"sk-123456789"},{...idea,ideas:[idea.ideas[0],{...idea.ideas[1],extra:"leak"}]},
    {...idea,ideas:[idea.ideas[0],{...idea.ideas[1],predict:"no"}]},
    {...idea,ideas:[idea.ideas[0],{...idea.ideas[1],rule:idea.ideas[0].rule}]}]) {
    h.ctx.modelRegistry.complete=async()=>reply(bad)
    await h.warn("run")
  }
  await h.run("status",/trials 0/)
  for(let i=0;i<12;i++) await h.run("note Independent evidence "+i)
  let body
  h.ctx.modelRegistry.complete=async(_,ctx)=>{body=JSON.parse(ctx.messages[0].content[0].text);return reply(idea)}
  await h.warn("run",/their sources/)
  assert.equal(body.evidence.length,12)
  assert.ok(body.evidence.every(f=>f.id>2))
  const dir=join(home,"sweetdream")
  for(const f of readdirSync(dir)) assert.doesNotMatch(readFileSync(join(dir,f)).toString(),/raw fixture tool result|raw fixture tool arguments|private fixture task text|sk-123456789|Fakeaaa|ghp_ABCDEF123|incorrect second verification/)
})
test("Settings generations reject stale results; write transactions do not span model calls",async()=>{
  const h=await setup("stale")
  let finish
  h.ctx.modelRegistry.complete=()=>new Promise(resolve=>{finish=resolve})
  const pending=h.warn("run",/stale trial|stale result/)
  const other=harness("stale")
  await other.run("off",/This project is off/)
  await other.run("on",/This project is on/)
  finish(reply(idea))
  await pending
  await h.run("status",/trials 0/)
})
test("Concurrent approval allows one identical phrase, and three different matches are limited to two",async()=>{
  const h=await setup("race")
  for(let i=1;i<=4;i++) {
    await h.run("run",/pending/)
    await h.run("verify "+i+" yes Independent test "+i,/supported/)
  }
  const barrier=new SharedArrayBuffer(4)
  const statuses=await Promise.all([1,2].map(async id=>{
    const worker=new Worker(new URL(import.meta.url),{workerData:{id,root,barrier}})
    const [message]=await once(worker,"message")
    return message.kind
  }))
  assert.deepEqual(statuses.sort(),["info","warning"])
  await h.run("status",/active 1/)
  await h.run("approve 3 cold start",/active/)
  await h.run("approve 4 diagnostics",/active/)
  h.start()
  const last=h.context().messages.at(-1)
  assert.equal(JSON.parse(last.content.split("\n").at(-1)).length,2)
})
test("A queued review runs once after a non-canceled tool task; changing models or canceling prevents it",async()=>{
  const h=await setup("scheduled")
  await h.run("next Queued question",/review is queued/i)
  await h.warn("run",/A review is in progress or queued/)
  h.start();h.end()
  h.start();h.tool();h.end(true)
  assert.equal(h.calls.length,0)
  h.start();h.tool();h.end()
  await new Promise(resolve=>setImmediate(resolve))
  await h.run("show 1",/pending/)
  assert.match(JSON.stringify(h.calls[0][1]),/Queued question.*read/)
  h.start();h.tool();h.end()
  await h.run("next");await h.run("cancel",/Cancelled/)
  h.start();h.tool();h.end()
  await h.run("next");h.ctx.model.id="new"
  h.start();h.tool();h.end()
  assert.equal(h.calls.length,1)
})
test("Repeated or insufficient evidence, or facts added during review, do not create trials",async()=>{
  const h=harness("insufficient")
  await h.run("on")
  await h.run("note Cold start")
  await h.run("note Coldstart!")
  await h.warn("run",/two distinct pieces of evidence/)
  assert.equal(h.calls.length,0)
  await h.run("note Other conditions are the same")
  h.ctx.modelRegistry.complete=async()=>reply({insufficient:"A measurement after warm-up is needed"})
  await h.warn("run",/A measurement after warm-up is needed/)
  h.ctx.modelRegistry.complete=async()=>reply(idea)
  await h.warn("run",/their sources/)
  h.ctx.modelRegistry.complete=async()=>{
    await h.run("note Another new observation")
    return reply({...idea,sources:[1,3]})
  }
  await h.warn("run",/stale trial|stale result/)
  await h.run("status",/trials 0/)
})
test("Cancel an in-flight review and ignore its late response",async()=>{
  const h=await setup("cancel")
  let finish,signal
  h.ctx.modelRegistry.complete=(_,__,o)=>new Promise(resolve=>{finish=resolve;signal=o.signal})
  await h.run("next")
  h.start();h.tool();h.end()
  await h.run("cancel")
  assert.equal(signal.aborted,true)
  finish(reply(idea))
  await new Promise(resolve=>setImmediate(resolve))
  await h.run("status",/trials 0/)
})
const microtask=()=>new Promise(r=>setImmediate(r))
function act(h,name,bad=false,command=""){
  const toolCallId=String(Math.random())
  h.event("tool_execution_start",{toolCallId,toolName:name,args:{command}})
  h.tool({toolName:name,toolCallId,isError:bad})
  return h.context()
}
async function exercise(h,fail=false,first="read",second="bash",cmd="npm run typecheck -- privateFlag"){
  h.start("private fixture user request")
  const hint=act(h,first)
  act(h,second,fail,cmd)
  h.end()
  await microtask()
  return hint
}
const candidate={choice:0,yes:"The check can run in this environment",no:"The check may be missing a dependency"}
test("Automatic reviews limit calls and payload; a skip or invalid reply creates no rule",async()=>{
  const h=harness("budget")
  await h.run("auto")
  let calls=0,checked=0
  h.ctx.modelRegistry.complete=async(_,payload,opts)=>{
    calls++
    assert.equal(payload.tools,undefined)
    assert.equal(opts.maxRetries,0)
    const input=JSON.parse(payload.messages[0].content[0].text)
    assert.ok(input.samples.length<=8)
    assert.deepEqual(input.choices,[{cue:"read:ok",target:"typecheck"}])
    assert.doesNotMatch(JSON.stringify(payload),/privateFlag|private fixture user request/)
    checked++
    return reply([{skip:true},{choice:99,yes:"wrong",no:"right"},{...candidate,extra:"ignored"},{...candidate,no:candidate.yes}][calls-1])
  }
  for(let i=0;i<15;i++) await exercise(h)
  assert.equal(calls,4)
  assert.equal(checked,4)
  const other=harness("budget")
  await exercise(other)
  assert.equal(other.calls.length,0)
  const report=(await h.run("review",/4\/4/)).text
  assert.doesNotMatch(report,/A\d+ \[/)
})
test("Read-only browsing, unknown commands, concurrent tools, canceled tasks, and pause do not trigger reviews",async()=>{
  const h=harness("filters")
  await h.run("auto")
  for(let i=0;i<4;i++){
    await exercise(h,false,"ls","read")
    await exercise(h,true,"ls","bash","npm test && echo raw")
    h.start();act(h,"read");act(h,"edit",true);h.end(true)
    h.start()
    for(const name of ["ls","read"]){
      h.event("tool_execution_start",{toolCallId:name,toolName:name,args:{}})
      h.tool({toolName:name,toolCallId:name,isError:true})
    }
    h.end()
  }
  await h.run("pause")
  await exercise(h);await exercise(h)
  assert.equal(h.calls.length,0)
})
test("Conflicting first checks retire the rule; a manually disabled rule stays off",async()=>{
  const h=harness("withdraw")
  await h.run("auto")
  h.ctx.modelRegistry.complete=async()=>reply(candidate)
  await exercise(h)
  await exercise(h)
  await h.run("review",/testing.*0\/2/)
  await exercise(h,true)
  await exercise(h,false)
  await h.run("review",/retired/)
  const other=harness("blocked")
  await other.run("auto")
  other.ctx.modelRegistry.complete=async()=>reply(candidate)
  for(let i=0;i<4;i++) assert.equal(await exercise(other),undefined)
  assert.match(JSON.stringify(await exercise(other)),/In two later observations in this directory/)
  await other.run("forget A1",/Disabled A1/)
  for(let i=0;i<6;i++) assert.equal(await exercise(other),undefined)
  const r=await other.run("review",/blocked/)
  assert.doesNotMatch(r.text,/A2/)
})
test("Disabling automatic reviews or recording new evidence invalidates a late model response",async()=>{
  for(const cancel of [true,false]){
    const h=harness("cross"+cancel)
    await h.run("auto")
    let finish
    h.ctx.modelRegistry.complete=()=>new Promise(r=>{finish=r})
    await exercise(h);await exercise(h)
    if(cancel){await h.run("off");await h.run("auto")}
    else await exercise(h)
    finish(reply(candidate))
    await microtask()
    assert.doesNotMatch((await h.run("review")).text,/A1/)
  }
})
test("An endpoint change prevents queued requests and discards old manual and automated replies",async()=>{
  const h=await setup("endpoint")
  await h.run("next")
  h.ctx.model.baseUrl="http://localhost/test"
  h.start();h.tool();h.end()
  await microtask()
  assert.equal(h.calls.length,0)
  let finish
  h.ctx.modelRegistry.complete=()=>new Promise(resolve=>{finish=resolve})
  const pending=h.warn("run",/stale trial|stale result/)
  h.ctx.model.baseUrl="http://localhost/changed"
  finish(reply(idea))
  await pending
  await h.run("status",/trials 0/)
  await h.run("auto")
  await exercise(h)
  await exercise(h)
  h.ctx.model.baseUrl="http://localhost/again"
  finish(reply(candidate))
  await microtask()
  assert.doesNotMatch((await h.run("review")).text,/A1/)
})
test("Revoking math access does not stop project review; project off does not cancel math exploration",async()=>{
  const h=await setup("scope")
  process.env.SWEETDREAM_MATH_DIR=join(root,"samples")
  let finish,signal
  h.ctx.modelRegistry.complete=(_,__,opts)=>new Promise(resolve=>{finish=resolve;signal=opts.signal})
  const run=h.run("run",/pending/)
  await h.run("deny",/Revoked model access/)
  assert.equal(signal.aborted,false)
  finish(reply(idea))
  await run
  await h.run("allow")
  const math=h.run("explore",/The conditions are still insufficient/)
  await h.run("off")
  assert.equal(signal.aborted,false)
  finish(reply({skip:"The conditions are still insufficient"}))
  await math
  delete process.env.SWEETDREAM_MATH_DIR
})
test("Concurrent tools at the 32nd step do not become confirmed adjacency",async()=>{
  const h=harness("parallelCutoff")
  await h.run("auto")
  for(let i=0;i<3;i++){
    h.start()
    for(let j=0;j<30;j++)act(h,"unsupported")
    act(h,"read")
    for(const name of ["edit","write"]){
      h.event("tool_execution_start",{toolName:name,toolCallId:name})
      h.tool({toolName:name,toolCallId:name,isError:true})
    }
    h.end()
  }
  await microtask()
  assert.equal(h.calls.length,0)
  await h.run("review",/Recorded tasks 0/)
})
const englishTransfer={
  question:"Can the integral bound for this series establish convergence?",
  derivation:"Exchange integration and summation to bound the series.",
  attempt:"For this series the integral bound gives convergence by comparison."
}
async function transferFixture(name,{question,derivation,attempt},expected){
  const h=harness(name)
  const math=join(root,name+"-collection")
  mkdirSync(math)
  writeFileSync(join(math,"indexing.md"),"---\ntags: [tool_idea]\n---\nExchange summation and integration for a nonnegative series.")
  writeFileSync(join(math,"application.md"),"Compare a convergent series with an integral using a direct bound.")
  writeFileSync(join(math,"independent.md"),"> [!question]\n> "+question)
  process.env.SWEETDREAM_MATH_DIR=math
  let calls=0
  try{
    await h.run("allow")
    h.ctx.modelRegistry.complete=async(_model,body)=>{
      calls++
      const data=JSON.parse(body.messages[0].content[0].text)
      const quote=s=>s.split("\n")[0].replace(/^>\s*/,"").slice(0,30).trimEnd()
      assert.match(body.systemPrompt,/Use the language the user requests/)
      if(calls===1){
        assert.deepEqual(Object.keys(data).sort(),["A","B"])
        return reply({method:"Integral bound",trigger:"A nonnegative series",derivation,
          boundary:"The terms must be nonnegative.",quotes:{A:quote(data.A.text),B:quote(data.B.text)}})
      }
      assert.deepEqual(Object.keys(data).sort(),["Q","hypothesis"])
      return reply({verdict:"supported",attempt,
        counterexample:"Signed terms would require a separate argument.",check:"Compare the first two partial sums with the bound.",
        quote:quote(data.Q.text),variation:"Compare a series with signed terms."})
    }
    const result=await h.run("explore")
    assert.equal(calls,2)
    const file=result.text.split("\n").at(-1)
    assert(file.endsWith("/Method.md")||file.endsWith("\\Method.md"))
    const info=JSON.parse(readFileSync(file.replace(/Method\.md$/,"index.json"),"utf8"))
    assert.equal(info.trail.win,expected,JSON.stringify({summary:info.summary,score:info.trail.score}))
    assert.equal(info.trail.score,expected?2:0)
    const publicReport=readFileSync(file,"utf8")
    if(expected){
      assert.match(result.text,/specific application and check available/)
      assert.match(publicReport,/Transfer verdict · Supported on this question/)
    }else{
      assert.match(result.text,/The attempt lacks distinct evidence/)
      assert.match(result.text,/^SweetDream · Integral bound · Model proposed support; transfer check did not pass/m)
      assert.match(publicReport,/Transfer verdict · Model proposed support; transfer check did not pass/)
      assert.doesNotMatch(publicReport,/Transfer verdict · Supported on this question/)
    }
    return {h,file}
  }finally{delete process.env.SWEETDREAM_MATH_DIR}
}
test("English exploration captures distinct evidence and reopens a legacy report without rewriting it",async()=>{
  const {h,file}=await transferFixture("english-exploration",englishTransfer,true)
  const math=join(root,"english-exploration-collection")
  process.env.SWEETDREAM_MATH_DIR=math
  try{
    const report=readFileSync(file)
    const legacy=file.replace(/Method\.md$/,"\u65b9\u6cd5.md")
    renameSync(file,legacy)
    assert((await h.run("last")).text.endsWith(legacy))
    assert.deepEqual(readFileSync(legacy),report)
  }finally{delete process.env.SWEETDREAM_MATH_DIR}
})
test("the same English word or pair repeated in both scopes does not count as a transfer win",async()=>{
  await transferFixture("english-single-term",{...englishTransfer,attempt:"This series looks interesting; this is not a derivation."},false)
  await transferFixture("english-repeated-term",{...englishTransfer,attempt:"This series is a series; that is all."},false)
  await transferFixture("english-shared-pair",{...englishTransfer,attempt:"The bound and the series both appear here, but no reasoning follows."},false)
})
test("original Han and LaTeX evidence checks still work",async()=>{
  await transferFixture("han-legacy",{
    question:"\u8bf7\u5224\u65ad\u6b64\u7ea7\u6570\u662f\u5426\u6536\u655b\uff1f",
    derivation:"\u6bd4\u8f83\u7ea7\u6570\u5404\u9879\u5e76\u4f30\u8ba1\u4e0a\u754c\u3002",
    attempt:"\u8fd9\u91cc\u5148\u7528\u79ef\u5206\u4e0a\u754c\u5904\u7406\u7ea7\u6570\u3002"
  },true)
  await transferFixture("latex-legacy",{
    question:"Does the expression $\\lim x_n$ exist for every bounded sequence?",
    derivation:"Convert the task to $\\lim x_n$ before using a monotonic sequence theorem.",
    attempt:"For $\\lim x_n$, an explicit upper bound and monotonic behavior imply existence."
  },true)
})
test("Invalid arguments cannot silently cancel or suppress a running task",async()=>{
  const h=await setup("strictArgs")
  await h.run("next")
  await h.warn("cancel unexpected",/dream/)
  await h.run("status",/review is queued/i)
  await h.run("cancel")
})

}

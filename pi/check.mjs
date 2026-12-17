import assert from "node:assert/strict"
import { registerHooks } from "node:module"
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from "node:fs"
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
  question:"下次在空缓存启动时仍将超时吗？", when:"网络可达且缓存为空",
  ideas:[{name:"缓存过期",rule:"空缓存能避免超时",predict:"no"}, {name:"服务延迟",rule:"空缓存仍超时",predict:"yes"}],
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
    start:(prompt="客户要求冷启动排查")=>event("before_agent_start",{messageType:"user",prompt}),
    context:(messages=[{role:"user",content:"客户要求冷启动排查"}])=>event("context",{messages}),
    tool:(opts={})=>event("tool_execution_end",{toolName:"read",durationMs:2,isError:false,...opts}),
    end:(aborted=false)=>event("agent_settled",{aborted})}
}
async function setup(name) {
  const h=harness(name)
  await h.run("on",/开启/)
  await h.run("note 旧缓存导致超时",/#1/)
  await h.run("note 网络可达",/#2/)
  return h
}
if (workerData) {
  const h=harness("race")
  const a=new Int32Array(workerData.barrier)
  if (Atomics.add(a,0,1)===0) Atomics.wait(a,0,1,3000)
  else Atomics.notify(a,0)
  parentPort.postMessage(await h.run("approve "+workerData.id+" 冷启动排查"))
} else {
test("数学探索先征求同意，拒绝不发送，换模型或端点需要重新授权",async()=>{
  const h=harness("math")
  const vault=join(root,"samples")
  mkdirSync(vault)
  writeFileSync(join(vault,"方法.md"),"---\ntags: [math,tool_idea]\n---\n用积分方式控制序列的每个非负项。")
  writeFileSync(join(vault,"案例.md"),"对非负可积函数序列的总和使用积分单调性。")
  writeFileSync(join(vault,"新题.md"),"> [!question] 问题\n> 证明给定的正项级数收敛的一个充分条件。")
  process.env.SWEETDREAM_MATH_DIR=vault
  const prompts=[]
  let choice=false, count=0
  h.ctx.mode="tui"
  h.ctx.ui.confirm=async(_,msg)=>{prompts.push(msg);return choice}
  h.ctx.modelRegistry.complete=async()=>{count++;return reply({skip:"条件仍然不够"})}
  await h.run("explore",/未授权/)
  assert.equal(count,0)
  choice=true
  await h.run("explore",/条件仍然不够/)
  await h.run("explore",/条件仍然不够/)
  assert.equal(count,2)
  assert.equal(prompts.length,2)
  h.ctx.model={id:"other",provider:"test"}
  await h.run("explore",/条件仍然不够/)
  assert.equal(prompts.length,3)
  choice=false
  h.ctx.model.baseUrl="http://127.0.0.1:1"
  await h.run("explore",/未授权/)
  assert.equal(count,3)
  assert.equal(prompts.length,4)
  delete process.env.SWEETDREAM_MATH_DIR
})
test("默认关闭，执行后的工具只记状态，取消、空任务、重开均不记",async()=>{
  const h=harness("default")
  await h.run("status",/关闭/)
  await h.warn("run",/开启/)
  h.start();h.tool();h.end()
  assert.equal(h.calls.length,0)
  await h.run("on",/开启/)
  h.start();h.end()
  h.start();h.tool({durationMs:undefined});h.end()
  h.start();h.tool();h.end(true)
  h.start();h.tool();await h.run("off");await h.run("on");h.end()
  await h.run("status",/证据 0/)
  h.start("私有任务文本");h.tool({durationMs:0,result:"原始工具结果",args:"原始参数"});h.tool({isError:true});h.end();h.end()
  await h.run("history",/read 成功1 失败1/)
  await h.run("status",/证据 1/)
  await h.warn("run",/两条/)
  assert.equal(h.calls.length,0)
})
test("试验冻结、验证、人工批准、临时召回、撤销和反例再研究",async()=>{
  const h=await setup("lifecycle")
  await h.run("run",/试验 #1.*pending/)
  const [model,payload,options]=h.calls[0]
  assert.equal(model,h.ctx.model)
  assert.equal(payload.tools,undefined)
  assert.ok(options.signal && options.maxTokens>0 && options.timeoutMs>0)
  assert.equal(h.calls.length,1)
  await h.run("show 1",/yes.*空缓存仍超时[\s\S]*no.*空缓存能避免超时[\s\S]*旧缓存导致超时/)
  await h.warn("approve 1 冷启动排查",/状态/)
  await h.warn("verify 1 yes 旧缓存 导致超时！",/重复/)
  await h.run("verify 1 no 空缓存时用时两秒",/supported/)
  await h.warn("verify 1 yes 错误复核",/状态/)
  h.start();assert.equal(h.context(),undefined);h.end()
  await h.run("approve 1 冷启动排查",/active/)
  h.start("无关");assert.equal(h.context(),undefined);h.end()
  h.start()
  const messages=[{role:"user",content:"冷启动排查"},{role:"assistant",content:[]},{role:"toolResult"},{role:"toolResult"}]
  const before=structuredClone(messages)
  const result=h.context(messages).messages
  assert.deepEqual(messages,before)
  assert.equal(result.length,before.length)
  assert.deepEqual(result.slice(1),before.slice(1))
  assert.match(JSON.stringify(result),/SweetDream.*空缓存能避免超时/)
  assert.doesNotMatch(JSON.stringify(result),/空缓存仍超时/)
  assert.equal(h.context([...messages,{role:"user",content:"刚才的问题不用管了"}]),undefined)
  h.end()
  assert.equal(h.context(),undefined)
  const other=harness("lifecycle")
  h.start();await other.run("off");await other.run("on");assert.equal(h.context(),undefined)
  h.start()
  await other.run("revoke 1 空缓存仍然失败",/revoked/)
  assert.equal(h.context(),undefined)
  h.end()
  await h.run("show 1",/空缓存仍然失败/)
  await h.warn("approve 1 冷启动排查",/状态/)
  await h.run("run 后续对比",/#2/)
  assert.match(JSON.stringify(h.calls[1][1]),/空缓存仍然失败/)
  const prior=JSON.parse(h.calls[1][1].messages[0].content[0].text).evidence[0].prior
  assert.deepEqual(prior,{question:idea.question,outcome:"no"})
  await h.run("revoke 2 无法复现",/revoked/)
  await h.run("history",/recall/)
  const separate=harness("outside")
  separate.start();assert.equal(separate.context(),undefined);await separate.run("status",/关闭/)
})
test("不可信输入不调用模型，错误响应不保存，模型只读最近十二条",async()=>{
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
  await h.run("status",/试验 0/)
  for(let i=0;i<12;i++) await h.run("note 独立证据"+i)
  let body
  h.ctx.modelRegistry.complete=async(_,ctx)=>{body=JSON.parse(ctx.messages[0].content[0].text);return reply(idea)}
  await h.warn("run",/来源/)
  assert.equal(body.evidence.length,12)
  assert.ok(body.evidence.every(f=>f.id>2))
  const dir=join(home,"sweetdream")
  for(const f of readdirSync(dir)) assert.doesNotMatch(readFileSync(join(dir,f)).toString(),/原始工具结果|原始参数|私有任务文本|sk-123456789|Fakeaaa|ghp_ABCDEF123|错误复核/)
})
test("开关代次拦截过期调用，写入事务不横跨模型调用",async()=>{
  const h=await setup("stale")
  let finish
  h.ctx.modelRegistry.complete=()=>new Promise(resolve=>{finish=resolve})
  const pending=h.warn("run",/过期/)
  const other=harness("stale")
  await other.run("off",/关闭/)
  await other.run("on",/开启/)
  finish(reply(idea))
  await pending
  await h.run("status",/试验 0/)
})
test("两条并行批准只允许一个相同短语，三条不同匹配限制两条",async()=>{
  const h=await setup("race")
  for(let i=1;i<=4;i++) {
    await h.run("run",/pending/)
    await h.run("verify "+i+" yes 独立测试"+i,/supported/)
  }
  const barrier=new SharedArrayBuffer(4)
  const statuses=await Promise.all([1,2].map(async id=>{
    const worker=new Worker(new URL(import.meta.url),{workerData:{id,root,barrier}})
    const [message]=await once(worker,"message")
    return message.kind
  }))
  assert.deepEqual(statuses.sort(),["info","warning"])
  await h.run("status",/生效 1/)
  await h.run("approve 3 冷启动",/active/)
  await h.run("approve 4 排查",/active/)
  h.start()
  const last=h.context().messages.at(-1)
  assert.equal(JSON.parse(last.content.split("\n").at(-1)).length,2)
})
test("预约只在有工具且未取消的任务结束后生效一次，切模型和主动取消可阻止",async()=>{
  const h=await setup("scheduled")
  await h.run("next 预约问题",/已预约/)
  await h.warn("run",/已有/)
  h.start();h.end()
  h.start();h.tool();h.end(true)
  assert.equal(h.calls.length,0)
  h.start();h.tool();h.end()
  await new Promise(resolve=>setImmediate(resolve))
  await h.run("show 1",/pending/)
  assert.match(JSON.stringify(h.calls[0][1]),/预约问题.*read/)
  h.start();h.tool();h.end()
  await h.run("next");await h.run("cancel",/取消/)
  h.start();h.tool();h.end()
  await h.run("next");h.ctx.model.id="new"
  h.start();h.tool();h.end()
  assert.equal(h.calls.length,1)
})
test("重复证据、证据不足、复盘期间新增事实都不建试验",async()=>{
  const h=harness("insufficient")
  await h.run("on")
  await h.run("note 冷启动")
  await h.run("note 冷 启动！")
  await h.warn("run",/两条不同/)
  assert.equal(h.calls.length,0)
  await h.run("note 其他条件相同")
  h.ctx.modelRegistry.complete=async()=>reply({insufficient:"需要预热后的测量"})
  await h.warn("run",/需要预热后的测量/)
  h.ctx.modelRegistry.complete=async()=>reply(idea)
  await h.warn("run",/来源/)
  h.ctx.modelRegistry.complete=async()=>{
    await h.run("note 又有新观察")
    return reply({...idea,sources:[1,3]})
  }
  await h.warn("run",/过期/)
  await h.run("status",/试验 0/)
})
test("取消已经发出的异步复盘，忽略迟到的答复",async()=>{
  const h=await setup("cancel")
  let finish,signal
  h.ctx.modelRegistry.complete=(_,__,o)=>new Promise(resolve=>{finish=resolve;signal=o.signal})
  await h.run("next")
  h.start();h.tool();h.end()
  await h.run("cancel")
  assert.equal(signal.aborted,true)
  finish(reply(idea))
  await new Promise(resolve=>setImmediate(resolve))
  await h.run("status",/试验 0/)
})
const microtask=()=>new Promise(r=>setImmediate(r))
function act(h,name,bad=false,command=""){
  const toolCallId=String(Math.random())
  h.event("tool_execution_start",{toolCallId,toolName:name,args:{command}})
  h.tool({toolName:name,toolCallId,isError:bad})
  return h.context()
}
async function exercise(h,fail=false,first="read",second="bash",cmd="npm run typecheck -- privateFlag"){
  h.start("不应进入后台的用户请求")
  const hint=act(h,first)
  act(h,second,fail,cmd)
  h.end()
  await microtask()
  return hint
}
const candidate={choice:0,yes:"检查可在当前环境运行",no:"检查依赖可能不完整"}
test("自动模式限制请求频率和发送字段，拒答和畸形回复均无规则",async()=>{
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
    assert.doesNotMatch(JSON.stringify(payload),/privateFlag|用户请求/)
    checked++
    return reply([{skip:true},{choice:99,yes:"错",no:"对"},{...candidate,extra:"忽略"},{...candidate,no:candidate.yes}][calls-1])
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
test("纯浏览、未知命令、并行工具、中止任务和暂停都不触发自动复盘",async()=>{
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
test("前两次验证矛盾则停用，手动停用后不复活",async()=>{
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
  assert.match(JSON.stringify(await exercise(other)),/本目录两次后续观察/)
  await other.run("forget A1",/已停用/)
  for(let i=0;i<6;i++) assert.equal(await exercise(other),undefined)
  const r=await other.run("review",/blocked/)
  assert.doesNotMatch(r.text,/A2/)
})
test("自动请求在途时关停，或出现新证据，迟到的模型输出均丢弃",async()=>{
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
test("模型端点变化后预约不发，手动与后台复盘不接受旧答复",async()=>{
  const h=await setup("endpoint")
  await h.run("next")
  h.ctx.model.baseUrl="http://localhost/test"
  h.start();h.tool();h.end()
  await microtask()
  assert.equal(h.calls.length,0)
  let finish
  h.ctx.modelRegistry.complete=()=>new Promise(resolve=>{finish=resolve})
  const pending=h.warn("run",/过期/)
  h.ctx.model.baseUrl="http://localhost/changed"
  finish(reply(idea))
  await pending
  await h.run("status",/试验 0/)
  await h.run("auto")
  await exercise(h)
  await exercise(h)
  h.ctx.model.baseUrl="http://localhost/again"
  finish(reply(candidate))
  await microtask()
  assert.doesNotMatch((await h.run("review")).text,/A1/)
})
test("撤销数学授权不打断项目复盘，项目关闭不取消数学探索",async()=>{
  const h=await setup("scope")
  process.env.SWEETDREAM_MATH_DIR=join(root,"samples")
  let finish,signal
  h.ctx.modelRegistry.complete=(_,__,opts)=>new Promise(resolve=>{finish=resolve;signal=opts.signal})
  const run=h.run("run",/pending/)
  await h.run("deny",/授权/)
  assert.equal(signal.aborted,false)
  finish(reply(idea))
  await run
  await h.run("allow")
  const math=h.run("explore",/不强行/)
  await h.run("off")
  assert.equal(signal.aborted,false)
  finish(reply({skip:"条件仍不足"}))
  await math
  delete process.env.SWEETDREAM_MATH_DIR
})
test("第 32 步同批并发不会误学为确定的相邻关系",async()=>{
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
  await h.run("review",/有效任务 0/)
})
test("非法参数不能默默执行取消或压制正在进行的任务",async()=>{
  const h=await setup("strictArgs")
  await h.run("next")
  await h.warn("cancel unexpected",/dream/)
  await h.run("status",/已预约/)
  await h.run("cancel")
})

}

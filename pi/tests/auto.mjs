import assert from "node:assert/strict"
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs"
import { join } from "node:path"
import { rig, filename, secret, task, privateMarkers, messageText, read } from "./pi.mjs"

const [extension, cli] = process.argv.slice(2);
assert(extension && cli)

const missingRead = {name:"read",path:"missing.txt"}
const listDir = {name:"ls",path:"."}
const reflections=[]
const autoAnswer=JSON.stringify({choice:0,yes:"可访问目录中，已列出的条目可能仍然可读",no:"条目可能在读取前发生变化或不可访问"})

function background(body) {
  if (!messageText(body.messages[0]).includes("Pi 的后台观察者")) return
  reflections.push(body)
  return autoAnswer
}
const {root,agent,other,session,close} = await rig({extension,cli,tools:"ls,read",background})
try {
  const autoDir=join(root,"自动 项目")
  mkdirSync(autoDir)
  writeFileSync(join(autoDir,filename),secret)
  const marker="本目录两次后续观察中"
  async function routine(rpc, expected=false, fail=true){
    const result=await rpc("prompt",task,listDir,fail ? missingRead : read,"ok")
    const tools=result.events.filter(e=>e.type==="tool_execution_end")
    assert.deepEqual(tools.map(e=>[e.toolName,!!e.isError]),[["ls",false],["read",fail]])
    const seen=result.calls.map(call=>call.messages.some(m=>messageText(m).includes(marker)))
    assert.deepEqual(seen,[false,expected,false])
    assert(!result.calls.some(call=>JSON.stringify(call).includes("已列出的条目")))
    assert(!(await rpc("get_messages")).data.messages.some(m=>messageText(m).includes(marker)))
    console.log("Pi ls → read",fail?"报错":"正常",expected?"中途召回":"无召回")
  }
  await session(autoDir,async(rpc,dream)=>{
    await dream("auto")
    await rpc("prompt","普通对话","ok")
    await routine(rpc)
    assert.equal(reflections.length,0)
  })
  await session(autoDir,async(rpc,dream)=>{
    await routine(rpc)
    for(let i=0;i<80;i++){
      await new Promise(r=>setTimeout(r,25))
      if((await rpc("prompt","/dream review")).ui.includes("[testing]")) break
    }
    assert.equal(reflections.length,1)
    const call=reflections[0]
    assert(!call.tools?.length)
    assert.deepEqual(call.messages.map(m=>m.role),["system","user"])
    for(const m of privateMarkers) assert(!JSON.stringify(call).includes(m))
    const payload=JSON.parse(messageText(call.messages.at(-1)))
    assert.deepEqual(payload,{samples:[{id:2,seq:["ls:ok","read:error"]},{id:1,seq:["ls:ok","read:error"]}],choices:[{cue:"ls:ok",target:"read"}]})
    console.log("后台模型输入已核对",JSON.stringify(payload))
    assert.match((await dream("review")).ui,/testing.*0\/2/)
    await routine(rpc)
    assert.match((await dream("review")).ui,/testing.*1\/2/)
    await routine(rpc)
    assert.match((await dream("review")).ui,/active.*2\/2/)
  })
  await session(other,async(rpc,dream)=>{
    writeFileSync(join(other,filename),secret)
    await routine(rpc)
    assert.match((await dream("status")).ui,/关闭/)
  })
  await session(autoDir,async(rpc,dream)=>{
    await routine(rpc,true)
    await routine(rpc,true,false)
    assert.match((await dream("review")).ui,/retired/)
    await routine(rpc)
    await dream("off")
    await routine(rpc)
    assert.equal(reflections.length,1)
  })
  for(const f of readdirSync(join(agent,"sweetdream"))){
    const bytes=readFileSync(join(agent,"sweetdream",f))
    for(const value of privateMarkers) assert(!bytes.includes(value))
  }
  console.log("通过 Pi 自动模式，模型由回环服务模拟。")
} finally {
  close()
}

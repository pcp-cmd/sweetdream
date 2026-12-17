import assert from "node:assert/strict"
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs"
import { join } from "node:path"
import { rig, filename, secret, task, privateMarkers, messageText, read } from "./pi.mjs"

const [extension, cli] = process.argv.slice(2);
assert(extension && cli)

const missingRead = {name:"read",path:"missing.txt"}
const listDir = {name:"ls",path:"."}
const reflections=[]
const autoAnswer=JSON.stringify({choice:0,yes:"Entries listed in an accessible directory may still be readable",no:"Entries might change or become inaccessible before being read"})

function background(body) {
  if (!messageText(body.messages[0]).includes("background observer for Pi")) return
  reflections.push(body)
  return autoAnswer
}
const {root,agent,other,session,close} = await rig({extension,cli,tools:"ls,read",background})
try {
  const autoDir=join(root,"Automatic Review Workspace")
  mkdirSync(autoDir)
  writeFileSync(join(autoDir,filename),secret)
  const marker="In two later observations in this directory"
  async function routine(rpc, expected=false, fail=true){
    const result=await rpc("prompt",task,listDir,fail ? missingRead : read,"ok")
    const tools=result.events.filter(e=>e.type==="tool_execution_end")
    assert.deepEqual(tools.map(e=>[e.toolName,!!e.isError]),[["ls",false],["read",fail]])
    const seen=result.calls.map(call=>call.messages.some(m=>messageText(m).includes(marker)))
    assert.deepEqual(seen,[false,expected,false])
    assert(!result.calls.some(call=>JSON.stringify(call).includes("Entries listed in an accessible directory")))
    assert(!(await rpc("get_messages")).data.messages.some(m=>messageText(m).includes(marker)))
    console.log("Pi ls → read",fail?"tool error":"no error",expected?"recalled during the task":"no recall")
  }
  await session(autoDir,async(rpc,dream)=>{
    await dream("auto")
    await rpc("prompt","Ordinary conversation","ok")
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
    console.log("Background model payload checked",JSON.stringify(payload))
    assert.match((await dream("review")).ui,/testing.*0\/2/)
    await routine(rpc)
    assert.match((await dream("review")).ui,/testing.*1\/2/)
    await routine(rpc)
    assert.match((await dream("review")).ui,/active.*2\/2/)
  })
  await session(other,async(rpc,dream)=>{
    writeFileSync(join(other,filename),secret)
    await routine(rpc)
    assert.match((await dream("status")).ui,/This project is off/)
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
  console.log("Pi automatic review passed with a model simulated by a loopback server.")
} finally {
  close()
}

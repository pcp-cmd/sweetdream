import assert from "node:assert/strict"
import { spawn } from "node:child_process"
import { createInterface } from "node:readline"
import { once } from "node:events"
import { fileURLToPath } from "node:url"

if (process.argv.includes("--fixture")) {
  const { serve, ToolError } = await import("../stdio.ts")
  const inputSchema = {
    type:"object", additionalProperties:false, required:["subject"],
    properties:{
      subject:{type:"string",minLength:1,maxLength:12},
      phase:{type:"string",enum:["ask","resume"]},
      refs:{type:"array",items:{type:"string",minLength:1},minItems:1},
      active:{type:"boolean"}
    }
  }
  let calls=0,aborts=0
  serve([{name:"note",description:"Local fixture",inputSchema}],async (name,args,signal)=>{
    calls++
    switch(args.subject){
      case "secret": throw new Error("错误 C:\\private\\secrets.txt")
      case "system": throw Object.assign(new Error("系统内部异常"),{code:"EACCESS"})
      case "type": throw new TypeError("内部错误")
      case "domain": throw new Error("原始证据不存在。")
      case "controlled": throw new ToolError("Verify refs first.")
      case "suspend":
        signal.addEventListener("abort",()=>{aborts++},{once:true})
        await once(signal,"abort")
        return "late"
      default: return {name,args,calls,aborts}
    }
  },()=>console.error(JSON.stringify({closed:true,aborts})))
} else {
  await test()
}

async function test(){
  const child=spawn(process.execPath,["--experimental-strip-types","--disable-warning=ExperimentalWarning",
    fileURLToPath(import.meta.url),"--fixture"],{windowsHide:true})
  const ended=once(child,"close")
  const timer=setTimeout(()=>child.kill(),12000)
  const reader=createInterface({input:child.stdout})[Symbol.asyncIterator]()
  let stderr=""
  child.stderr.setEncoding("utf8").on("data",s=>stderr+=s)
  const send=(method,params,id)=>child.stdin.write(JSON.stringify({jsonrpc:"2.0",method,params,id})+"\r\n")
  const receive=async id=>{
    const {value,done}=await reader.next()
    assert(!done,stderr)
    const msg=JSON.parse(value)
    assert.equal(msg.jsonrpc,"2.0")
    assert.equal(msg.id,id)
    return msg
  }
  let serial=0
  const ask=(method,params)=>{
    send(method,params,++serial)
    return receive(serial)
  }
  const call=async(args,failed=false)=>{
    const {result}=await ask("tools/call",{name:"note",arguments:args})
    assert.equal(result.isError,failed)
    assert.equal(result.content[0].type,"text")
    return JSON.parse(result.content[0].text)
  }
  try {
    child.stdin.write("{\n")
    assert.equal((await receive(null)).error.code,-32700)
    assert.equal((await ask("tools/list")).error.code,-32002)
    assert.equal((await ask("initialize")).error.code,-32602)
    const ready=(await ask("initialize",{protocolVersion:"2025-06-18",clientInfo:{name:"fixture",version:"1"},capabilities:{}})).result
    assert.equal(ready.protocolVersion,"2025-06-18")
    assert.equal(ready.serverInfo.version,"0.12.0")
    assert.deepEqual(ready.capabilities,{tools:{}})
    assert.equal((await ask("tools/list")).error.code,-32002)
    send("notifications/initialized")
    assert.equal((await ask("tools/list")).result.tools[0].name,"note")
    assert.equal((await ask("tools/call",{name:"other"})).error.code,-32602)
    assert.equal((await ask("tools/call",{name:"note",arguments:[]})).error.code,-32602)
    assert.equal((await ask("unknown")).error.code,-32601)
    const good={subject:"矩阵\n秩",phase:"resume",refs:["e1"],active:false}
    for (const bad of [{},{subject:""},{subject:"x".repeat(13)},{...good,phase:"oops"},{...good,refs:[]},
      {...good,refs:[1]},{...good,refs:[""]},{...good,active:"false"},{...good,toString:"x"},
      {...good,["__proto__"]:true}]){
      assert((await call(bad,true)).error)
    }
    assert.deepEqual(await call(good),{name:"note",args:good,calls:1,aborts:0})
    const symbols="𝕍".repeat(12)
    assert.equal((await call({subject:symbols})).args.subject,symbols)
    assert((await call({subject:symbols+"𝕍"},true)).error)
    assert.equal((await call({subject:"domain"},true)).error,"原始证据不存在。")
    assert.equal((await call({subject:"controlled"},true)).error,"Verify refs first.")
    for (const subject of ["secret","system","type"])
      assert.doesNotMatch((await call({subject},true)).error,/private|内部|stdio\.ts/)
    send("tools/call",{name:"note",arguments:{subject:"suspend"}},"long")
    send("tools/call",{name:"note",arguments:{subject:"duplicate"}},"long")
    assert.equal((await receive(null)).error.code,-32600)
    assert.deepEqual((await ask("ping")).result,{})
    send("notifications/cancelled",{requestId:"long"})
    send("notifications/cancelled",{requestId:"long"})
    assert.equal((await call(good)).aborts,1)
    send("tools/call",{name:"note",arguments:{subject:"suspend"}},0)
    assert.deepEqual((await ask("ping")).result,{})
    child.stdin.end()
    const [code]=await ended
    assert.equal(code,0,stderr)
    assert((await reader.next()).done)
    assert.deepEqual(JSON.parse(stderr),{closed:true,aborts:2})
    console.log("✓ MCP 握手、工具发现、参数拒绝、异常遮蔽、并发 ping、取消与 EOF 退出")
  } finally {
    clearTimeout(timer)
    if(child.exitCode===null)child.kill()
  }
}

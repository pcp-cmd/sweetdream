import assert from "node:assert/strict"
import { spawn } from "node:child_process"
import { once } from "node:events"
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs"
import { createServer } from "node:http"
import { tmpdir } from "node:os"
import { join, resolve } from "node:path"
import { createInterface } from "node:readline"

export const filename = "raw-input-4501.txt"
export const secret = "raw-output-9206"
export const task = "raw-task-3017"
export const privateMarkers = [task, filename, secret, "raw-invalid-6208", "private fixture note not to be saved"]
export const read = { name: "read", path: filename }

export function messageText({ content }) {
  return typeof content === "string" ? content : (content ?? []).map(c => c.text).join("\n")
}

function stream(res, model, id, answer) {
  if(answer?.mockHttp){
    res.writeHead(answer.mockHttp,{"Content-Type":"application/json"})
    return res.end(JSON.stringify({error:{message:answer.code,code:answer.code,type:answer.code}}))
  }
  res.writeHead(200, { "Content-Type": "text/event-stream" })
  function send(delta, finish_reason = null) {
    const data = { id:"test-"+id, object:"chat.completion.chunk", created:1, model,
      choices:[{index:0, delta, finish_reason}] }
    res.write("data: " + JSON.stringify(data) + "\n\n")
  }
  send({role:"assistant"})
  if(answer?.mockLength){send({content:"incomplete"});send({},"length")}
  else if (typeof answer === "string") {
    send({content:answer})
    send({}, "stop")
  } else {
    const {name,path,args} = answer
    send({tool_calls:[{index:0,id:"call_read_"+id,type:"function",function:{name,arguments:JSON.stringify(args??{path})}}]})
    send({}, "tool_calls")
  }
  res.end("data: [DONE]\n\n")
}

export async function rig({extension,cli,tools,background,respond,ui:respondUI}) {
  const root = mkdtempSync(join(tmpdir(), "pi-sweetdream-"))
  const agent = join(root, "agent")
  const project = join(root, "Training Workspace")
  const other = join(root, "other")
  const vault = join(root, "Isolated Math Collection")
  const gap = join(root, "Isolated Archive")
  const requests = []
  let problem, replies
  const server = createServer(async (req,res) => {
    try {
      assert.equal(req.url, "/v1/chat/completions")
      let raw = ""
      for await (const part of req.setEncoding("utf8")) raw += part
      const body = JSON.parse(raw)
      assert(body.stream)
      const auto = background?.(body)
      if (!auto) requests.push(body)
      const choice=respond&&!auto?respond(body):undefined
      const answer=auto??(respond?(choice?.mockHttp||choice?.mockLength?choice:JSON.stringify(choice)):replies.shift())
      assert(answer,"Unexpected model request")
      stream(res,body.model,requests.length,answer)
    } catch(e) {
      problem = e
      res.writeHead(400).end("Fixture failure")
    }
  })
  function close() {
    server.close()
    server.closeAllConnections()
    rmSync(root,{recursive:true,force:true,maxRetries:3})
  }
  try {
    server.listen(0,"127.0.0.1")
    await once(server,"listening")
    for(const path of [agent,project,other,vault,gap]) mkdirSync(path)
    if(tools) writeFileSync(join(project,filename),secret)
    writeFileSync(join(agent,"models.json"),JSON.stringify({providers:{localtest:{
      api:"openai-completions",baseUrl:"http://127.0.0.1:"+server.address().port+"/v1",
      apiKey:"local-only",models:[{id:"sim",contextWindow:65536,maxTokens:4096}]
    }}}))
    writeFileSync(join(agent,"settings.json"),JSON.stringify({retry:{enabled:false}}))
  } catch(e) {
    close()
    throw e
  }
  const env = {
    HOME:root, USERPROFILE:root, LOCALAPPDATA:root, APPDATA:root,
    TMP:root, TEMP:root, TMPDIR:root, PI_CODING_AGENT_DIR:agent, SWEETDREAM_MATH_DIR:vault, SWEETDREAM_ARCHIVE_DIR:gap, PI_OFFLINE:"1",
    PATH:process.env.PATH, SystemRoot:process.env.SystemRoot, ComSpec:process.env.ComSpec
  }
  async function session(cwd,test) {
    const child = spawn(process.execPath,[
      resolve(cli),"--mode","rpc","--offline","--no-session","-ne","-e",resolve(extension),
      "--no-skills","--no-prompt-templates","--no-context-files","--no-mcp","--no-approve",
      "--no-themes",...(tools ? ["--tools",tools] : []),"--provider","localtest","--model","sim"
    ],{cwd,env,windowsHide:true})
    const closed = once(child,"close")
    const lines = createInterface({input:child.stdout,crlfDelay:Infinity})[Symbol.asyncIterator]()
    let stderr="", seq=0
    child.stderr.setEncoding("utf8").on("data",s=>stderr+=s)
    async function rpc(type,message,...answers) {
      const start=requests.length, id=String(++seq), events=[]
      replies=answers.slice()
      const timer=setTimeout(()=>child.kill(),20000)
      try {
        child.stdin.write(JSON.stringify(type==="set_model"?{id,type,...message}:{id,type,message})+"\n")
        let response
        while(true) {
          const line=await lines.next()
          if(problem) throw problem
          assert(!line.done,"Pi RPC interrupted at "+(message || type)+"\n"+stderr)
          const e=JSON.parse(line.value)
          assert.notEqual(e.type,"extension_error",line.value)
          assert(!e.aborted && e.message?.stopReason!=="error",line.value)
          if(e.type==="extension_ui_request" && ["confirm","select","input","editor"].includes(e.method)) {
            if(!respondUI) throw new Error("Unexpected manual input after approval: "+line.value)
            const value=await respondUI(e)
            child.stdin.write(JSON.stringify({type:"extension_ui_response",id:e.id,...(e.method==="confirm"?{confirmed:value===true}:{value})})+"\n")
          }
          if(e.type==="response" && e.id===id){
            assert(e.success,e.error)
            response=e
          } else events.push(e)
          if(!response) continue
          if(type==="prompt" && response.data.disposition!=="handled" && !events.some(v=>v.type==="agent_settled")) continue
          if(tools==="read" && answers.length===3 && !events.some(v=>v.method==="notify" && v.message.includes("pending"))) continue
          const ui=events.filter(v=>v.method==="notify").map(v=>v.message).join("\n")
          const calls=requests.slice(start)
          if(type==="prompt") assert.equal(response.data.disposition,message.startsWith("/")?"handled":"started",message)
          if(!respond) assert.equal(calls.length,answers.length,message+"\n"+ui+"\n"+stderr)
          return {data:response.data,events,calls,ui}
        }
      } finally { clearTimeout(timer) }
    }
    async function dream(command,...answers) {
      const result=await rpc("prompt","/dream "+command,...answers)
      assert(result.ui,"Missing Pi notification for "+command)
      console.log("/dream "+command,"\n"+result.ui)
      return result
    }
    try {
      const {data}=await rpc("get_state")
      assert.equal(data.model?.provider,"localtest",stderr)
      assert.equal(data.model.id,"sim")
      await test(rpc,dream)
    } finally {
      child.stdin.end()
      const timer=setTimeout(()=>child.kill(),5000)
      const [code]=await closed
      clearTimeout(timer)
      assert.equal(code,0,stderr)
    }
  }
  return {root,agent,project,other,vault,gap,session,close}
}

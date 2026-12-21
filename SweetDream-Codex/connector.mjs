// The signed-in Codex client owns authentication. No API key or long-lived Site credential.
import {spawn} from "node:child_process"
import {createInterface} from "node:readline"
import {isAbsolute,join} from "node:path"
import {readFileSync} from "node:fs"
import {check,globalLibrary,project} from "./project.ts"
import {Rejected,must} from "./wire.mjs"
import app from "./package.json" with {type:"json"}
import {reconcile} from "./sync.mjs"

const config=join(project,"connection.json")
const offline="暂时无法连接已绑定的 SweetDream 云端。请检查 Codex 登录、网络和插件连接。"
export function connected(){return globalLibrary&&check(config)}
// The first inventory also opens the signed-in connector. Allow for cold start
// without extending the timeout of a write or retrying an uncertain operation.
function firstInventory(method,params,initial){
  return initial && method==="mcpServer/tool/call" &&
    params?.arguments?.op==="inventory" && params.arguments.cursor===0
}
export function requestTimeout(method,params,initial){
  return firstInventory(method,params,initial) ? 90000 : 35000
}
// The signed-in bridge can return its own timeout before our timer fires.
// A timed-out connection can keep returning the same failure immediately.
// Only an explicit read-only check re-opens it once. Ordinary research
// never waits for a second connection, even if the bridge is still down.
class FirstReadTimeout extends Rejected {}
export function requestResult(method,params,initial,response){
  const error=response?.error
  if(firstInventory(method,params,initial) && error?.code===-32603 &&
     /\b(?:timed out|timeout|deadline exceeded)\b/i.test(error.message) &&
     !/\b(?:denied|invalid|unauthorized|forbidden|permission|cancelled|canceled|authentication|401|403|429)\b/i.test(error.message)){
    throw new FirstReadTimeout("独立 Codex 连接首次读取清单超时，本次未核对云端。可继续使用已保存的本机记录。")
  }
  if(!response||response.error)throw new Rejected(offline)
  return response.result
}
export async function useConnection(open,mode,signal){
  signal?.throwIfAborted()
  try{return await open()}catch(e){
    if(mode!=="check"||!(e instanceof FirstReadTimeout))throw e
    signal?.throwIfAborted()
    return open()
  }
}
async function withClient(setup,callback,signal){
  must(isAbsolute(setup.codex)&&check(setup.codex)&&/^asdk_app_sites_[a-z0-9]{32}$/.test(setup.app),"请检查 Codex 和私有插件绑定。")
  must(/^[0-9a-f]{64}$/.test(setup.library),"缺少云端记忆库绑定。")
  signal?.throwIfAborted()
  // An ephemeral transport context is required by mcpServer/tool/call. No model turn.
  const child=spawn(setup.codex,["app-server","--listen","stdio://"],{
    cwd:project,windowsHide:true,stdio:["pipe","pipe","ignore"]})
  const lines=createInterface({input:child.stdout})
  const pending=new Map()
  let seq=0,dead=false,initial=true
  function finish(){
    if(dead)return
    dead=true
    for(const cb of pending.values())cb()
    pending.clear()
    lines.close()
    child.stdin.end()
    if(child.exitCode==null&&!child.killed)child.kill()
  }
  const stop=()=>finish()
  child.on("error",stop)
  child.on("exit",stop)
  child.stdin.on("error",stop)
  child.stdout.on("error",stop)
  signal?.addEventListener("abort",stop,{once:true})
  const send=o=>{if(!dead)child.stdin.write(JSON.stringify(o)+"\n")}
  lines.on("line",line=>{
    let o
    try{o=JSON.parse(line)}catch{return}
    if(o.method){
      // Never approve an interactive prompt programmatically.
      if(o.id!=null)send({id:o.id,error:{code:-32601,message:"Interactive requests are not supported"}})
      return
    }
    pending.get(o.id)?.(o)
  })
  async function call(method,params){
    must(!dead,offline)
    const first=initial
    if(method==="mcpServer/tool/call")initial=false
    const id=++seq
    const result=await new Promise(resolve=>{
      const timer=setTimeout(stop,requestTimeout(method,params,first))
      pending.set(id,response=>{
        pending.delete(id)
        clearTimeout(timer)
        resolve(response)
      })
      send({method,params,id})
    })
    signal?.throwIfAborted()
    return requestResult(method,params,first,result)
  }
  try{
    await call("initialize",{clientInfo:{name:"sweetdream",title:"SweetDream",version:app.version},capabilities:{experimentalApi:true}})
    send({method:"initialized"})
    const threadId=(await call("thread/start",{ephemeral:true,cwd:project})).thread.id
    const list=async()=>{
      const status=await call("mcpServerStatus/list",{threadId,serverName:"codex_apps",detail:"toolsAndAuthOnly"})
      const tools=status.data.find(s=>s.name==="codex_apps")?.tools??{}
      return Object.keys(tools).filter(k=>k.endsWith(".dream_sync")&&tools[k]?._meta?.connector_id===setup.app)
    }
    let keys=await list()
    if(!keys.length){
      await call("app/list",{threadId,forceRefetch:true,limit:10})
      keys=await list()
    }
    must(keys.length===1,"未找到绑定的云端同步工具，请检查私人插件是否已经更新。")
    const invoke=async args=>{
      const r=await call("mcpServer/tool/call",{threadId,server:"codex_apps",tool:keys[0],arguments:args})
      must(!r?.isError,"云端拒绝此次同步，请检查绑定和记录，稍后重试。")
      try{return JSON.parse(r.content[0].text)}catch{throw new Rejected("云端答复不完整，未继续合并。")}
    }
    return await callback(invoke)
  }finally{
    signal?.removeEventListener("abort",stop)
    finish()
  }
}
let active=Promise.resolve()
export function synchronize(mode="both",signal){
  const next=active.then(async()=>{
    if(!connected())return {mode,aligned:false,offline:true,warning:"本地库尚未绑定云端，未同步。"}
    const setup=JSON.parse(readFileSync(config,"utf8"))
    signal?.throwIfAborted()
    return useConnection(()=>withClient(setup,endpoint=>reconcile(endpoint,setup.library,mode,signal),signal),mode,signal)
  })
  active=next.catch(()=>{})
  return next
}
export async function background(mode,signal){
  if(!connected())return
  try{return await synchronize(mode,signal)}
  catch(e){return {mode,aligned:false,offline:true,warning:e instanceof Rejected?e.message:offline}}
}

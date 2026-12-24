import {join} from "node:path"
import {spawnSync} from "node:child_process"
import {readFileSync,readdirSync} from "node:fs"
import {data,check,globalLibrary} from "./project.ts"
import {ToolError} from "./stdio.ts"

// A binding is local administrative data, never inferred from the words of a study.
export function destination(topic) {
  if(!globalLibrary||!/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(topic))return
  const base=join(data,"manuscripts",topic)
  if(!check(join(data,"manuscripts"),true)||!check(base,true))return
  const file=join(base,"binding.json")
  if(!check(file))return
  const {label,child,root,format}=JSON.parse(readFileSync(file,"utf8"))
  const pending=join(base,"pending")
  const queued=check(pending,true)?readdirSync(pending).filter(n=>/^[a-f0-9]{64}\.json$/.test(n)).length:0
  const directory=format==="snapshot"?join(root,"研究树","08-SweetDream 完整研究稿.md"):join(root,child??"","SweetDream 研究稿","00 研究目录.md")
  return {source:label,directory,queued,localOnly:true}
}

function publish(topic,draft) {
  const target=destination(topic)
  if(!target) {
    if(draft)throw new ToolError("本题尚未绑定本机知识库。请先核对获准的来源。")
    return
  }
  if(!draft&&!target.queued)return
  const script=join(import.meta.dirname,"archive.py")
  // Never put the manuscript or the run token into argv, or pass the run to Python.
  const command=process.platform==="win32"?"python.exe":"python3"
  const result=spawnSync(command,["-B","-X","utf8",script,draft?"receive":"flush","--topic",topic],{
    shell:false,windowsHide:true,encoding:"utf8",input:draft?JSON.stringify(draft):"",
    stdio:["pipe","pipe","pipe"],env:{...process.env,SWEETDREAM_DATA_DIR:data}})
  if(result.error||!result.stdout)throw new ToolError("本机稿件归档未完成。请核实 Python 和待交付文件。")
  const outcome=JSON.parse(result.stdout)
  if(result.status!==0||outcome.published!==true)
    throw new ToolError("本机稿件尚未归档。"+(outcome.warning??"请核对暂存文件与目标库。"))
  return outcome
}

export function saveManuscript(topic,{name,round,text,cue}) {
  return publish(topic,{name,round,text,cue})
}

export function handleQueue(topic,opening) {
  try {return opening?destination(topic):publish(topic)}
  catch(e) {
    return {published:false,warning:e instanceof ToolError?e.message:"本机稿件目录需要核对。已保存的笔记和断点不受影响。"}
  }
}

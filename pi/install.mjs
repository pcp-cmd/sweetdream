import {spawnSync} from "node:child_process"
import {existsSync,readFileSync,readdirSync,realpathSync,statSync} from "node:fs"
import {homedir} from "node:os"
import {basename,dirname,isAbsolute,join,resolve} from "node:path"
import {fileURLToPath,pathToFileURL} from "node:url"

const here=dirname(fileURLToPath(import.meta.url))
const name="sweetdream-pi"
const decode=f=>JSON.parse(readFileSync(f,"utf8").replace(/^\uFEFF/,""))
const canon=p=>process.platform==="win32"?p.toLowerCase():p
function identity(p){
  const real=realpathSync.native(p)
  return canon(real)
}
function localPath(ref,base){
  if(ref.startsWith("file://"))return fileURLToPath(ref)
  if(ref.startsWith("file:"))return resolve(base,ref.slice(5))
  if(isAbsolute(ref) || /^\.{1,2}[\\/]/.test(ref))return resolve(base,ref)
}
function identify(source,base){
  const p=localPath(source,base)
  if(!p) return /^(?:(?:npm:)?sweetdream-pi(?:@[^/]+)?$|(?:git:|https?:\/\/).*[\/:]sweetdream(?:-pi)?(?:\.git)?(?:#.*)?$)/i.test(source)?{source}:undefined
  const exists=existsSync(p)
  const root=(exists&&statSync(p).isFile())||/\.ts$/i.test(p)?dirname(p):p
  const manifest=join(root,"package.json")
  if(existsSync(manifest)){
    const pkg=decode(manifest)
    if(pkg.name===name && pkg.pi?.extensions?.some(s=>/(^|[\\/])sweetdream\.ts$/i.test(s)))return {source,path:identity(root)}
    return
  }
  // A missing older registration still merits a visible removal prompt.
  if(/^sweetdream(?:-pi)?(?:-\d+(?:\.\d+){1,3}(?:-[\w.]+)?)?$/i.test(basename(root)) || /(?:^|[\\/])sweetdream\.ts$/i.test(source))
    return {source,path:existsSync(root)?identity(root):canon(resolve(root))}
}
function settingsCandidates(dir){
  const file=join(dir,"settings.json")
  if(!existsSync(file))return []
  const d=decode(file)
  if(!d || typeof d!=="object" || Array.isArray(d))throw Error("设置文件不是对象。")
  return ["packages","extensions"].flatMap(key=>{
    const entries=d[key]??[]
    if(!Array.isArray(entries))throw Error("设置文件中的 "+key+" 不是列表。")
    return entries.map(v=>typeof v==="string"?v:v?.source??v?.path).filter(v=>typeof v==="string")
  })
}
export function installationPlan(source,{agentDir=process.env.PI_CODING_AGENT_DIR||join(homedir(),".pi","agent"),cwd=process.cwd()}={}){
  const target=identity(source)
  const dirs=[...new Set([resolve(agentDir),join(resolve(cwd),".pi")])]
  const matches=[]
  for(const dir of dirs){
    for(const ref of settingsCandidates(dir)){
      const hit=identify(ref,dir)
      if(hit)matches.push(hit)
    }
    const extensions=join(dir,"extensions")
    if(existsSync(extensions)){
      for(const entry of readdirSync(extensions,{withFileTypes:true})){
        if(!entry.isDirectory()&&!entry.isFile()&&!entry.isSymbolicLink())continue
        const path=join(extensions,entry.name)
        if(!(entry.name==="sweetdream.ts" || existsSync(join(path,"package.json"))))continue
        const hit=identify(path,dir)
        if(hit)matches.push(hit)
      }
    }
  }
  if(!matches.length)return {state:"ready",matches}
  if(matches.length===1 && matches[0].path===target)return {state:"registered",matches}
  return {state:"conflict",matches}
}
function main(){
  const argv=process.argv.slice(2)
  if(argv.length>1||(argv.length&&!["--check","--install"].includes(argv[0])))throw Error("用法：node install.mjs [--check|--install]")
  const plan=installationPlan(here)
  if(plan.state==="registered"){
    console.log("这个目录已注册。重启 Pi，输入 /dream progress。")
    return
  }
  if(plan.state==="conflict"){
    console.error("发现其他 SweetDream 注册。只移除旧注册，不删除旧目录或断点。用 pi list 核对后运行 pi remove <旧注册来源>，再试。")
    for(const m of plan.matches)console.error("  "+m.source)
    process.exitCode=2
    return
  }
  if(argv[0]!=="--install"){
    console.log("当前全局与本工作目录未发现 SweetDream 旧注册。请运行 pi install "+JSON.stringify(here))
    return
  }
  const launcher=join(homedir(),".pi","agent","bin","pi-launcher.js")
  if(!existsSync(launcher))throw Error("未发现托管版 Pi。请使用 pi install <本目录的绝对路径>；无需另装本扩展依赖。")
  const p=spawnSync(process.execPath,[launcher,"install",here],{cwd:process.cwd(),stdio:"inherit",timeout:30_000,env:{...process.env,PI_OFFLINE:"1"},windowsHide:true})
  if(p.error || p.status!==0)throw Error("Pi 注册未成功。请核对 pi list；旧目录未删除。")
}
if(process.argv[1] && pathToFileURL(resolve(process.argv[1])).href===import.meta.url){
  try{main()}catch(e){console.error(e instanceof Error?e.message:"安装检查失败。");process.exitCode=1}
}

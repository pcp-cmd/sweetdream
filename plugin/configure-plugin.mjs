import {copyFileSync,existsSync,mkdirSync,readFileSync,writeFileSync} from "node:fs"
import {fileURLToPath,pathToFileURL} from "node:url"
import {dirname,join,resolve} from "node:path"

const here=dirname(fileURLToPath(import.meta.url))
const from=name=>JSON.parse(readFileSync(join(here,name+".template"),"utf8"))
const write=(out,file,value)=>writeFileSync(join(out,file),JSON.stringify(value,null,2)+"\n",{flag:"wx",mode:0o600})
export function configure(out,{name,id,website}){
  if(!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(name)||name.length>64)throw Error("请提供由你管理的私有插件名。")
  if(!/^asdk_app_[a-zA-Z0-9_-]{4,110}$/.test(id))throw Error("请提供由你管理的 App 标识。")
  const site=new URL(website)
  if(site.protocol!=="https:"||site.username||site.password||site.search||site.hash)throw Error("请提供没有账户信息或查询参数的 HTTPS 站点地址。")
  const path=resolve(out)
  if(existsSync(path))throw Error("输出目录已存在。请使用尚不存在的待审目录。")
  const app=from(".app.json"),p=from("plugin.json"),c=from(".codex-plugin/plugin.json")
  app.apps={[name]:{id}}
  for(const item of [p,c])item.name=name
  p.extensions["com.openai"].interface.websiteURL=site.href
  c.interface.websiteURL=site.href
  mkdirSync(join(path,".codex-plugin"),{recursive:true,mode:0o700})
  mkdirSync(join(path,"skills","sweetdream","agents"),{recursive:true,mode:0o700})
  write(path,".app.json",app)
  write(path,"plugin.json",p)
  write(path,".codex-plugin/plugin.json",c)
  for(const name of ["skills/sweetdream/SKILL.md","skills/sweetdream/agents/openai.yaml"])
    copyFileSync(join(here,name),join(path,name))
  return path
}
if(process.argv[1]&&pathToFileURL(resolve(process.argv[1])).href===import.meta.url){
  try{
    if(process.argv.length!==3)throw Error("用法：node configure-plugin.mjs <新输出目录>")
    const out=configure(process.argv[2],{name:process.env.SWEETDREAM_PLUGIN_NAME??"",id:process.env.SWEETDREAM_APP_ID??"",website:process.env.SWEETDREAM_PRIVATE_SITE??""})
    console.log("仅生成本地待审插件："+out+"。未连接、安装或发布。")
  }catch(e){console.error(e instanceof Error?e.message:"无法生成本地候选。");process.exitCode=1}
}

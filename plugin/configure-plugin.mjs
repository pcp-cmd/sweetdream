import {copyFileSync,existsSync,mkdirSync,readFileSync,writeFileSync} from "node:fs"
import {fileURLToPath,pathToFileURL} from "node:url"
import {dirname,join,resolve} from "node:path"

const here=dirname(fileURLToPath(import.meta.url))
const from=name=>JSON.parse(readFileSync(join(here,name+".template"),"utf8"))
const write=(out,file,value)=>writeFileSync(join(out,file),JSON.stringify(value,null,2)+"\n",{flag:"wx",mode:0o600})
export function configure(out,{name,id,website}){
  if(!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(name)||name.length>64)throw Error("Provide the name of a private plugin you administer.")
  if(!/^asdk_app_[a-zA-Z0-9_-]{4,110}$/.test(id))throw Error("Provide the ID of an app you administer.")
  const site=new URL(website)
  if(site.protocol!=="https:"||site.username||site.password||site.search||site.hash)throw Error("Use an HTTPS site URL without credentials, a query string, or a fragment.")
  const path=resolve(out)
  if(existsSync(path))throw Error("The output directory already exists. Choose a new directory for review.")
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
    if(process.argv.length!==3)throw Error("Usage: node configure-plugin.mjs <new-output-directory>")
    const out=configure(process.argv[2],{name:process.env.SWEETDREAM_PLUGIN_NAME??"",id:process.env.SWEETDREAM_APP_ID??"",website:process.env.SWEETDREAM_PRIVATE_SITE??""})
    console.log("Prepared the local plugin for review: "+out+". No connection, installation, or publication was performed.")
  }catch(e){console.error(e instanceof Error?e.message:"Could not prepare the local candidate.");process.exitCode=1}
}

import {resolve} from "node:path"
// Resolve from the installation, regardless of the research project's working directory.
process.env.SWEETDREAM_GLOBAL="1"
process.env.SWEETDREAM_DATA_DIR=resolve(import.meta.dirname,"..","..","data")
if(process.argv[2]==="--storage"){
  const {admin}=await import("./storage.mjs")
  await admin(process.argv.slice(3))
}else if(process.argv[2]==="--organize"){
  process.argv.splice(2,1)
  process.env.SWEETDREAM_HISTORY_PROJECTS="[]"
  await import("./organize.mjs")
}else if(["--catalog","--archive"].includes(process.argv[2])){
  const {spawnSync}=await import("node:child_process")
  const script=process.argv[2]==="--archive"?"archive.py":"catalog.py"
  const {status}=spawnSync("python.exe",["-B","-X","utf8",resolve(import.meta.dirname,script),...process.argv.slice(3)],{stdio:"inherit",windowsHide:true,shell:false})
  process.exitCode=status??1
}else if(process.argv[2]==="--descriptions"){
  // Explicit offline editorial operation. No research session or sync.
  const {inventory,receiveCaptions}=await import("./library.mjs")
  const {readFileSync}=await import("node:fs")
  const {Rejected}=await import("./wire.mjs")
  try{
    const op=process.argv[3]
    if(op==="apply"){
      const rows=JSON.parse(readFileSync(0,"utf8").replace(/^\uFEFF/,""))
      console.log(JSON.stringify({changed:receiveCaptions(rows)}))
    }else if(op==="export"){
      const {notes,captions}=inventory()
      const at=new Map(captions.map(c=>[c.id,c]))
      console.log(JSON.stringify(notes.map(({id,hash})=>at.get(id)??{id,hash,revision:0,summary:null})))
    }else throw new Rejected("请指定 export 或 apply。")
  }catch(e){
    console.error(e instanceof Rejected?e.message:"目录操作失败，未写入。请检查 UTF-8 输入和笔记完整性。")
    process.exitCode=1
  }
}else await import("./main.ts")

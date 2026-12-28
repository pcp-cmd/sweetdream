// An isolated SQLite workload with real Markdown mirrors. Never read user records.
import assert from "node:assert/strict"
import {mkdtempSync,realpathSync,rmSync,statSync,writeFileSync} from "node:fs"
import {tmpdir} from "node:os"
import {basename,dirname,join} from "node:path"
import {performance} from "node:perf_hooks"
import {DatabaseSync} from "node:sqlite"

const sizes=[100,1000,10000,100000]
const upto=Number(process.argv[2]??1000)
assert(sizes.includes(upto),"Choose 100, 1000, 10000 or 100000")
const parent=realpathSync(tmpdir())
const root=mkdtempSync(join(parent,"sd-scale-"))
Object.assign(process.env,{SWEETDREAM_GLOBAL:"0",SWEETDREAM_DATA_DIR:root,
  SWEETDREAM_MATH_DIR:join(root,"math"),SWEETDREAM_GAP_DIR:join(root,"gap"),SWEETDREAM_HISTORY_PROJECTS:"[]"})
const {file,data,configure}=await import("../../project.ts")
const {save}=await import("../../notes.ts")
const {indexResearch,validateResearch}=await import("../../research.mjs")
const {execute}=await import("../../tools.ts")
const {inspect}=await import("../../storage.mjs")
assert.equal(root,data)
assert(file.startsWith(join(root,"/")))
const call=(tool,params)=>execute("dream_"+tool,params,new AbortController().signal)
const rounded=x=>Math.round(x*10)/10
const median=xs=>rounded(xs.sort((a,b)=>a-b)[Math.floor(xs.length/2)])
const results=[]
let n=0
try{
  const {goal,run}=await call("start",{question:"带有同名异义条件的历史资料",history:"topic"})
  const target=await call("note",{run,text:"老试验在低温下缺少初始标定和稳定读数。",cue:"低温下两项条件仍缺。",
    research:{context:"低温版",needs:["初始标定","稳定读数"],outcome:"blocked",blocker:"无法区分漂移和延迟"}})
  const support=await call("note",{run,text:"已复算原始标定。",cue:"低温标定与原始记录一致。",
    research:{context:"低温版",provides:["初始标定"],evidence:"checked",observed:"逐项相符",test:"对照原表复算"}})
  n=2
  const start=Date.now()
  for(const size of sizes.filter(x=>x<=upto)){
    const begin=performance.now()
    let keys
    const db=new DatabaseSync(file)
    try{
      configure(db)
      // This setting affects only the synthetic bulk loader, never research
      // reads, production data or integrity verification.
      db.exec("PRAGMA cache_size=-131072")
      db.exec("BEGIN IMMEDIATE")
      // Speed up fixture creation only. Every sample has the real note format,
      // SHA-256, a local mirror and real research keys. No timing of bulk writes.
      const raw=db.prepare("SELECT markdown FROM note_documents WHERE id=?")
      const mark=db.prepare("UPDATE note_documents SET pending=0 WHERE id=?")
      while(n<size){
        n++
        const id="m-00000000-0000-4000-8000-"+String(n).padStart(12,"0")
        const d=validateResearch({context:"其他环境"+n%49,method:"测量"+n%13,needs:["稳定读数"],provides:["初始标定"]})
        const cue="同名读数来自其他条件，批次 "+n+"。"
        const row=save(db,goal.id,cue,[],[],cue,{id,created:start+n},"topic",d)
        indexResearch(db,id,d)
        writeFileSync(row.path,raw.get(id).markdown,{flag:"wx"})
        mark.run(id)
      }
      db.prepare("UPDATE topics SET updated=? WHERE id=?").run(start+n,goal.id)
      db.exec("COMMIT")
      keys=db.prepare("SELECT COUNT(*) AS n FROM research_keys").get().n
      assert.equal(db.prepare("SELECT COUNT(*) AS n FROM notes").get().n,size)
    }finally{db.close()}
    const buildMs=rounded(performance.now()-begin)
    const preview=[],resume=[],wrong=[],fresh=[]
    let hits=0,distractions=0
    let active=run
    for(let i=0;i<7;i++){
      const timed=async (bucket,name,args)=>{
        const t=performance.now()
        const value=await call(name,args)
        bucket.push(performance.now()-t)
        return value
      }
      const opening=await timed(resume,"start",{resume:goal.id,history:"topic"})
      active=opening.run
      assert.equal(opening.goal.notes,size)
      const match=await timed(preview,"memory",{run:active,view:"research",focus:{context:"低温版",provides:["稳定读数"]}})
      assert.equal(match.review.revisit.target,target.id)
      assert.equal(match.review.revisit.status,"uncertain")
      assert.deepEqual(match.review.revisit.conditions.map(c=>c.state),["reported","pending"])
      assert(match.review.revisit.conditions[0].via.includes(support.id))
      assert(match.cues.length<=3&&match.cues.some(c=>c.id===target.id))
      hits++
      const off=await timed(wrong,"memory",{run:active,view:"research",focus:{context:"非低温版",provides:["稳定读数"]}})
      if(off.review?.revisit)distractions++
      const plain=await timed(fresh,"memory",{run:active,view:"research"})
      assert.equal(plain.goal.notes,size)
    }
    assert.equal(distractions,0)
    const rec={size,keys,hit:hits,wrongContext:distractions,trials:preview.length,
      medianMs:{resume:median(resume),preview:median(preview),differentContext:median(wrong),overview:median(fresh)},
      databaseBytes:statSync(file).size,buildMs}
    results.push(rec)
    console.error(JSON.stringify(rec))
  }
  console.error("Checking all documents, research keys, references and mirrors")
  const audit=inspect()
  assert.equal(audit.local.notes,n)
  assert.equal(audit.research.records,n)
  assert.deepEqual(audit.mirrors,{missing:0,edited:0,pending:0})
  console.log(JSON.stringify({node:process.versions.node,platform:process.platform,synthetic:true,verified:audit.verified,
    mirrors:audit.mirrors,results},null,2))
}finally{
  const path=realpathSync(root)
  assert.equal(dirname(path),parent)
  assert.match(basename(path),/^sd-scale-\w+$/)
  console.error("Removing the isolated fixture")
  rmSync(path,{recursive:true,maxRetries:5,retryDelay:150})
  console.error("Cleaned up")
}

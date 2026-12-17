import assert from "node:assert/strict"
import {writeFileSync,readFileSync,readdirSync,appendFileSync} from "node:fs"
import {join} from "node:path"
import {rig,messageText} from "./pi.mjs"
const [extension,cli]=process.argv.slice(2)
const methodText="Integrate each term to compare convergence of the series"
const proofText="Compute each integral and check the boundary of the series"
let verdict, methodId=0, reuse=false, weak=false
const trials=[]
function respond(body){
  const {A,B,hypothesis,Q}=JSON.parse(messageText(body.messages.at(-1)))
  if(A){
    assert(B&&!Q)
    return {method:"Integral method "+(++methodId),trigger:"Compare the series with the integral",derivation:"Exchange the integral and the sum to compare the series",boundary:"The terms must be nonnegative",quotes:{A:methodText,B:proofText}}
  }
  assert(!A&&!B)
  const attempt=weak?"Immediate by the usual argument":reuse?trials[0].attempt:hypothesis.method+": compare the series with the integral; parameter "+Q.text.match(/\d+/)[0]
  trials.push({hypothesis,question:Q.text,attempt})
  return {verdict,attempt,quote:"Determine whether the series converges",counterexample:"It may fail without nonnegativity",check:"Independently bound the first interval from above",variation:"Estimate as the parameter approaches the boundary"}
}
const {vault,agent,project,session,close}=await rig({extension,cli,respond})
function write(name,text){writeFileSync(join(vault,name+".md"),"---\ntags: [math, tool_idea]\n---\n"+text)}
function logs(){
  const root=join(agent,"sweetdream-math")
  return readdirSync(root,{recursive:true,withFileTypes:true}).filter(f=>f.name==="index.json")
    .map(f=>join(f.parentPath,f.name)).sort().map(f=>JSON.parse(readFileSync(f,"utf8")))
}
function turn(rpc){
  return async (v,n,cmd="/dream explore")=>{
    verdict=v
    const {ui,calls}=await rpc("prompt",cmd)
    assert.equal(calls.length,n,ui)
    if(n)assert(ui.includes("Method.md"),ui)
    if(n===1)assert(ui.includes("Retest"),ui)
    console.log(cmd,n,v,ui.split("\n").find(s=>s.startsWith("Next"))??"")
    return ui
  }
}
try{
  for(let i=0;i<32;i++){
    write("source-"+i,methodText+"; "+proofText+". Example number "+i)
    writeFileSync(join(vault,"question-"+i+".md"),"> [!question] Question\n> Determine whether the series converges; the integral parameter is "+i+".\n\n## Solution\nKeep this answer out of the excerpt.")
  }
  await session(project,async rpc=>{
    await rpc("prompt","/dream allow")
    const run=turn(rpc)
    await run("supported",2)
    await run("limited",2)
  })
  await session(project,async rpc=>{
    const run=turn(rpc)
    const preview=await run("preview",0,"/dream preview")
    assert(preview.includes("Integral method 1"))
    await run("supported",1)
    assert.deepEqual(trials[0].hypothesis,trials[2].hypothesis)
    assert.notEqual(trials[0].question,trials[2].question)
    weak=true
    await run("supported",2)
    weak=false
    assert.equal(logs()[3].trail.score,0)
    await run("rejected",1)
    assert.deepEqual(trials[0].hypothesis,trials[4].hypothesis)
    assert.equal(logs()[4].trail.score,0)
    await run("rejected",2)
    await run("limited",1)
    assert.deepEqual(trials[1].hypothesis,trials[6].hypothesis)
    assert.equal(logs()[6].trail.score,0)
    await run("supported",2)
    const last=logs().at(-1)
    appendFileSync(join(vault,last.titles[0]+".md"),"\nThe source was edited.")
    await run("supported",2)
    await run("supported",2,"/dream fresh")
    reuse=true
    const same=await run("supported",1)
    assert.match(same,/Repeated the derivation on a different question/)
  })
  console.log("Passed 11 rounds of retesting, rejection, pause, restart, source changes, fresh exploration, and duplicate checks.")
} finally { close() }

const other=await rig({extension,cli,respond})
try{
  reuse=false
  for(let i=0;i<24;i++){
    writeFileSync(join(other.vault,"sample-"+i+".md"),"---\ntags: [tool_idea]\n---\n"+methodText+"; "+proofText+". Example number "+i)
    writeFileSync(join(other.vault,"problem-"+i+".md"),"> [!question]\n> Determine whether the series converges; the upper limit of the integral is "+i+".")
  }
  await other.session(other.project,async rpc=>{
    await rpc("prompt","/dream allow")
    const run=turn(rpc)
    await run("limited",2)
    const unresolved=trials.at(-1).hypothesis
    for(let i=0;i<3;i++){
      await run("supported",2)
      const favorite=trials.at(-1).hypothesis
      await run("rejected",1)
      assert.deepEqual(trials.at(-1).hypothesis,favorite)
    }
    await run("supported",2)
    await run("supported",1)
    assert.deepEqual(trials.at(-1).hypothesis,unresolved)
    await run("rejected",2)
    assert.match(await run("supported",1),/Already checked on three questions/)
    assert.deepEqual(trials.at(-1).hypothesis,unresolved)
    console.log("The second 11-round suite passed. After three failed follow-ups, the method first marked limited ranks before a newly supported method. The cap is three questions.")
  })
}finally{other.close()}

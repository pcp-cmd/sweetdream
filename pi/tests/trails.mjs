import assert from "node:assert/strict"
import {writeFileSync,readFileSync,readdirSync,appendFileSync} from "node:fs"
import {join} from "node:path"
import {rig,messageText} from "./pi.mjs"
const [extension,cli]=process.argv.slice(2)
const methodText="对每项积分比较级数的收敛性"
const proofText="计算每项积分并检验级数的边界"
let verdict, methodId=0, reuse=false, weak=false
const trials=[]
function respond(body){
  const {A,B,hypothesis,Q}=JSON.parse(messageText(body.messages.at(-1)))
  if(A){
    assert(B&&!Q)
    return {method:"积分法"+(++methodId),trigger:"比较级数和积分",derivation:"交换积分与求和，比较级数",boundary:"须满足非负条件",quotes:{A:methodText,B:proofText}}
  }
  assert(!A&&!B)
  const attempt=weak?"照例可得":reuse?trials[0].attempt:hypothesis.method+"，用积分比较级数，参数为"+Q.text.match(/\d+/)[0]
  trials.push({hypothesis,question:Q.text,attempt})
  return {verdict,attempt,quote:"判断这个级数是否收敛",counterexample:"去掉非负性则未必成立",check:"对第一个分段另算上界",variation:"参数趋近边界时的估计"}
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
    if(n)assert(ui.includes("方法.md"),ui)
    if(n===1)assert(ui.includes("沿用"),ui)
    console.log(cmd,n,v,ui.split("\n").find(s=>s.startsWith("后续"))??"")
    return ui
  }
}
try{
  for(let i=0;i<32;i++){
    write("材料"+i,methodText+"，"+proofText+"。案例编号"+i)
    writeFileSync(join(vault,"试题"+i+".md"),"> [!question] 问题\n> 判断这个级数是否收敛，积分比较的参数是 "+i+"。\n\n## 解析\n保留答案，不得泄漏。")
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
    assert(preview.includes("积分法1"))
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
    appendFileSync(join(vault,last.titles[0]+".md"),"\n来源已变更。")
    await run("supported",2)
    await run("supported",2,"/dream fresh")
    reuse=true
    const same=await run("supported",1)
    assert.match(same,/重复原推导/)
  })
  console.log("通过 11 轮换题、拒绝、暂停、重启、改源、强制探索和重复检查。")
} finally { close() }

const other=await rig({extension,cli,respond})
try{
  reuse=false
  for(let i=0;i<24;i++){
    writeFileSync(join(other.vault,"样本"+i+".md"),"---\ntags: [tool_idea]\n---\n"+methodText+"，"+proofText+"。案例编号"+i)
    writeFileSync(join(other.vault,"题面"+i+".md"),"> [!question]\n> 判断这个级数是否收敛，积分上限为 "+i+"。")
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
    assert.match(await run("supported",1),/已经检验三题/)
    assert.deepEqual(trials.at(-1).hypothesis,unresolved)
    console.log("第二组 11 轮通过。三次换题失败后，首轮受限的方法排在新获支持的方法前面。三题封顶。")
  })
}finally{other.close()}

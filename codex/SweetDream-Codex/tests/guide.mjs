import {after,test} from "node:test"
import assert from "node:assert/strict"
import {randomUUID} from "node:crypto"
import {mkdtempSync,rmSync,writeFileSync} from "node:fs"
import {tmpdir} from "node:os"
import {dirname,join,resolve} from "node:path"
import {guideCues,guideTitle,matchesGuide} from "../guide.mjs"
import {VERSION} from "../wire.mjs"

const root=mkdtempSync(join(tmpdir(),"sd-地图-"))
after(()=>{
  assert.equal(dirname(root),resolve(tmpdir()))
  rmSync(root,{recursive:true,force:true,maxRetries:4})
})
Object.assign(process.env,{SWEETDREAM_DATA_DIR:root,SWEETDREAM_MATH_DIR:join(root,"math"),
  SWEETDREAM_GAP_DIR:join(root,"gap"),SWEETDREAM_GLOBAL:"0"})
const {execute}=await import("../tools.ts")
const {receive,inventory,selectNotes}=await import("../library.mjs")
const call=(name,args={})=>execute("dream_"+name,args,new AbortController().signal)

test("only an explicit Topic A title matches, including beside Chinese characters",()=>{
  assert.equal(guideTitle,"研究地图 · Topic A")
  for(const q of ["Topic A","重新研究tOpIc-A的边界","(TOPIC  A)","TopicA"]) assert(matchesGuide(q))
  for(const q of [null,undefined,"","整数","Topic Analysis","Topic A2","xTopic A","Topic_AB","Topics A"]) assert(!matchesGuide(q))
})

test("map cues keep order, skip unrelated and malformed entries and fill missing slots",()=>{
  const cue=(id,hint)=>({topic:"map",id,kind:"cue",hint,untrusted:true})
  const map=cue("m","【地图】索引")
  const failure=cue("f","【失效 2026-08】缺条件")
  const branch=cue("b","【旁支 2026-08】同月")
  const fallback=[{...cue("p","其他笔记"),topic:"other"}]
  const lessons=[{...failure,id:"other",topic:"other"},{...branch,id:"excerpt",kind:"excerpt"},
    cue("invalid","【失效 2026-13】无效月份"),failure,failure,branch]
  const original=structuredClone(lessons)
  assert.deepEqual(guideCues({map,lessons,turn:1,fallback}),[map,{...failure,mapId:map.id},fallback[0]])
  assert.deepEqual(lessons,original)
  assert.deepEqual(guideCues({lessons,turn:1,fallback}),fallback)
  assert.deepEqual(guideCues({map:{...map,kind:"excerpt"},lessons,turn:1,fallback}),fallback)
  assert.deepEqual(guideCues({map,lessons:[branch],turn:1,fallback}),[map,{...branch,mapId:map.id},fallback[0]])
})

test("a staggered monthly sequence repeats in reference order without a shared cursor",()=>{
  const cue=(id,hint)=>({topic:"g",id,kind:"cue",hint,untrusted:true})
  const map=cue("m","【地图】错月安排")
  const months=["08","09","10","11","12"]
  const lessons=months.flatMap((month,i)=>[cue("f"+i,"【失效 2026-"+month+"】甲"),
    cue("b"+i,"【旁支 2026-"+months[(i+2)%5]+"】乙")])
  for(const turn of [0,3,1,4,2,2,10,9,5]) {
    const selected=guideCues({map,lessons,turn})
    assert.deepEqual(selected.map(c=>c.id),["m","f"+(turn%5),"b"+(turn%5)])
  }
})

const study=randomUUID(), created=Date.now()-50000
const months=["08","09","10","11","12"]
const lessons=months.flatMap((m,i)=>["失效","旁支"].map(kind=>({
  id:randomUUID(),study,created:created+i,body:m+" 月的"+kind+"原文",cue:"【"+kind+" 2026-"+m+"】条件 "+i,refs:[]
})))
const map={id:randomUUID(),study,created:created+8,body:"这是合成地图。",cue:"【地图】五个月",
  refs:lessons.map(n=>n.id)}
const packet={studies:[{id:study,question:guideTitle,updated:map.created}],notes:[...lessons,map]}

test("0.8.1 records can be imported twice and read by ID without mixing a guide into other projects",async()=>{
  assert.equal(VERSION,"0.8.1")
  assert.deepEqual(receive(packet),{changed:1,inserted:11})
  const before=inventory()
  assert.deepEqual(receive(packet),{changed:0,inserted:0})
  assert.deepEqual(inventory(),before)
  assert.deepEqual(selectNotes([map.id])[0].refs,map.refs)
  for(const question of [undefined,"概率问题","Topic Analysis","Topic ABC"]) {
    const args=question?{question}:{}
    const started=await call("start",{...args,history:"project"})
    assert.deepEqual(started.cues,[])
    assert.deepEqual((await call("note",{run:started.run,checkpoint:"稍后再看"})).cues,[])
  }
  const isolated=await call("start",{question:"Topic A"})
  assert.deepEqual(isolated.cues,[])
  await assert.rejects(call("memory",{run:isolated.run,id:"m-"+map.id}))
  const off=await call("start",{question:"Topic A",history:"off"})
  assert.deepEqual(off.cues,[])
  assert.deepEqual((await call("note",{run:off.run,text:"不查旧资料"})).cues,[])
  const directory=await call("memory",{topic:study})
  assert.equal(directory.notes.length,11)
})

test("recent unrelated notes do not displace the map and rotation follows the number of written bodies",async()=>{
  receive(packet)
  const ordinary=await call("start",{question:"无关课题"})
  for(let i=0;i<12;i++) await call("note",{run:ordinary.run,text:"新笔记 "+i})
  const start=await call("start",{question:"重新考察Topic-A",history:"project"})
  const {run,cues,goal}=start
  assert.equal(goal.notes,0)
  assert.equal(cues[0].id,"m-"+map.id)
  assert(cues.every(c=>c.topic===study&&c.untrusted===true))
  assert.deepEqual(cues.slice(1).map(c=>c.mapId),["m-"+map.id,"m-"+map.id])
  assert.deepEqual(cues.slice(1).map(c=>c.hint),[lessons[0].cue,lessons[3].cue])
  const opened=await call("memory",{run,id:cues[1].id})
  assert.equal(opened.text,lessons[0].body)
  assert.deepEqual((await call("memory",{run,id:cues[1].mapId})).refs,map.refs.map(id=>"m-"+id))
  assert.deepEqual((await call("note",{run,checkpoint:"可跳过提示"})).cues,cues)
  let prior
  for(let i=1;i<=5;i++) {
    const saved=await call("note",{run,text:"继续自己的研究 "+i})
    assert.equal(saved.cues[0].id,prior?.id??"m-"+map.id)
    assert.deepEqual(saved.cues.slice(1).map(c=>c.hint),[lessons[(i%5)*2].cue,lessons[((i+1)%5)*2+1].cue])
    const cp=await call("note",{run,checkpoint:"第 "+i+" 步"})
    assert.equal(cp.cues[0].id,saved.id)
    assert.deepEqual(cp.cues.slice(1),saved.cues.slice(1))
    prior=saved
  }
  const resumed=await call("start",{resume:goal.id,history:"project"})
  assert.equal(resumed.cues[0].id,prior.id)
  assert.deepEqual(resumed.cues.slice(1),cues.slice(1))
  const others=await call("start",{question:"无关课题",history:"project"})
  assert(others.cues.length>0&&others.cues.every(c=>c.topic!==study))
})

test("guide limits reads and links to the matching study and the exact guide title",async()=>{
  receive(packet)
  const other=await call("start",{question:guideTitle+" 备份"})
  const privateNote=await call("note",{run:other.run,text:"其他题目的原文"})
  const {run,goal,cues}=await call("start",{question:"Topic A 中途研究",history:"guide"})
  assert.equal(cues.length,3)
  assert(cues.every(c=>c.topic===study))
  assert.equal((await call("memory",{run,id:cues[1].id})).text,lessons[0].body)
  assert.deepEqual((await call("memory",{run,id:cues[1].mapId})).refs,map.refs.map(id=>"m-"+id))
  await assert.rejects(call("memory",{run,id:privateNote.id}))
  await assert.rejects(call("note",{run,text:"无权关联",refs:[privateNote.id]}))
  await assert.rejects(call("note",{run,text:run}))
  const own=await call("note",{run,text:"已核对",refs:[cues[1].id]})
  assert.deepEqual((await call("memory",{run,id:own.id})).refs,[cues[1].id])
  const next=await call("note",{run,text:"接着验证",refs:[own.id]})
  assert.equal(next.cues[0].id,own.id)
  assert.deepEqual((await call("note",{run,text:"关掉历史",history:"off"})).cues,[])
  assert.deepEqual((await call("note",{run,checkpoint:"只保留断点"})).cues,[])
  for(const id of [own.id,cues[1].id]) {
    await assert.rejects(call("memory",{run,id}))
    await assert.rejects(call("note",{run,text:"禁止关联",refs:[id]}))
  }
  const resume=await call("start",{resume:goal.id,history:"guide"})
  assert.equal(resume.cues[0].hint,"关掉历史")
  assert.equal((await call("memory",{run:resume.run,id:cues[1].id})).text,lessons[0].body)
  const wide=await call("start",{resume:goal.id,history:"project"})
  assert.equal((await call("memory",{run:wide.run,id:privateNote.id})).text,"其他题目的原文")
})

test("a guide request for a missing or unrelated title sees only its own notes",async()=>{
  receive(packet)
  for(const question of [undefined,"Topic Analysis"]) {
    const entry=await call("start",{...(question?{question}:{}),history:"guide"})
    const {run,cues}=entry
    assert.deepEqual(cues,[])
    const id="m-"+map.id
    await assert.rejects(call("memory",{run,id}))
    await assert.rejects(call("note",{run,text:"越界关联",refs:[id]}))
    const own=await call("note",{run,text:"只保存本题"})
    assert.equal((await call("memory",{run,id:own.id})).text,"只保存本题")
    assert.deepEqual((await call("note",{run,text:"再写一条",refs:[own.id]})).cues.map(c=>c.id),[own.id])
  }
})

test("only one valid map contributes, even with bad files, excessive refs or links into another topic",async()=>{
  receive(packet)
  const ordinary=await call("start",{question:"普通课题"})
  await call("note",{run:ordinary.run,text:"其他候选"})
  const newer=await call("start",{question:guideTitle})
  const own=await call("note",{run:newer.run,text:"另一条原文",cue:"【失效 2026-11】另一个主题内"})
  const next=await call("note",{run:newer.run,text:"另一张地图",cue:"【地图】新版",refs:["m-"+lessons[0].id,own.id]})
  const lookup=()=>call("start",{question:"Topic A",history:"project"})
  const latest=await lookup()
  assert.deepEqual(latest.cues.slice(0,2).map(c=>c.id),[next.id,own.id])
  assert.equal(latest.cues[1].mapId,next.id)
  assert.equal(latest.cues.length,3)
  assert(![study,newer.goal.id].includes(latest.cues[2].topic))
  const narrow=await call("start",{question:"Topic A",history:"guide"})
  assert.deepEqual(narrow.cues.map(c=>c.id),[next.id,own.id])
  await call("note",{run:newer.run,text:"【地图】仅为正文",refs:[own.id]})
  await call("note",{run:newer.run,text:"太多",cue:"【地图】超过上限",refs:Array(65).fill(own.id)})
  assert.equal((await lookup()).cues[0].id,next.id)
  writeFileSync(next.path,"手动修改")
  assert.equal((await lookup()).cues[0].id,"m-"+map.id)
})

// Public configurable title/keyword do not alter the scoped guide workflow.
test("explicit guide keywords are literal and can be Unicode",()=>{
  const old=process.env.SWEETDREAM_GUIDE_KEYWORD
  try {
    process.env.SWEETDREAM_GUIDE_KEYWORD="专题 (甲)"
    assert(matchesGuide("重访专题 (甲)的证明"))
    assert(!matchesGuide("重访专题 XX甲的证明"))
    assert(!matchesGuide("Topic A"))
    process.env.SWEETDREAM_GUIDE_KEYWORD="Topic B"
    assert(matchesGuide("研究topic-b的条件"))
    assert(!matchesGuide("Topic B2"))
  } finally {
    if(old===undefined)delete process.env.SWEETDREAM_GUIDE_KEYWORD
    else process.env.SWEETDREAM_GUIDE_KEYWORD=old
  }
})
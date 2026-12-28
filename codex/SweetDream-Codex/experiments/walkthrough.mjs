// A self-contained offline demonstration. The host model chooses what to
// investigate; this script supplies sample laboratory notes, not a researcher.
import assert from "node:assert/strict"
import {mkdtempSync,realpathSync,rmSync} from "node:fs"
import {basename,dirname,join} from "node:path"
import {tmpdir} from "node:os"

const base=realpathSync(tmpdir()),root=mkdtempSync(join(base,"sd-example-"))
Object.assign(process.env,{SWEETDREAM_GLOBAL:"0",SWEETDREAM_DATA_DIR:root,
  SWEETDREAM_MATH_DIR:join(root,"math"),SWEETDREAM_GAP_DIR:join(root,"gap"),SWEETDREAM_HISTORY_PROJECTS:"[]"})
try{
  const {data}=await import("../project.ts")
  assert.equal(data,root)
  const {execute}=await import("../tools.ts")
  const {inspect}=await import("../storage.mjs")
  const call=(name,args)=>execute("dream_"+name,args,new AbortController().signal)
  const context="甲仪器，低温，版本一"
  const {run,goal}=await call("start",{question:"低温下能否分辨延迟与漂移？",history:"topic"})
  const original=await call("note",{run,text:"现有数据不够，缺少初始标定和稳定读数，两者都要。",cue:"低温下无法分辨延迟与漂移。",
    research:{context,method:"比较首尾",needs:["初始标定","稳定读数"],blocker:"无法分辨延迟与漂移",outcome:"blocked"}})
  console.log("旧实验卡住了。",original.review.question)
  const calibration=await call("note",{run,text:"按原表逐项复算了标定。",cue:"初始标定已核对。",
    research:{context,provides:["初始标定"],test:"逐行对照标定单",observed:"三项相符",evidence:"checked",outcome:"progress"}})
  const retry=calibration.review.revisit
  assert.equal(retry.status,"partial")
  assert.equal(retry.target,original.id)
  console.log("补上标定，还缺",retry.conditions.find(x=>x.state==="missing").condition)
  await call("stop",{run,checkpoint:"找独立的稳定时段"})
  const fresh=await call("start",{resume:goal.id})
  console.log("续题读回断点。",fresh.goal.checkpoint)
  const preview=focus=>call("memory",{run:fresh.run,view:"research",focus})
  const hash=inspect().contentHash
  const comparison=await preview({context,against:original.id,provides:["平台期样本"]})
  assert.equal(comparison.review.signal,"compare")
  console.log("换了一种说法。",comparison.review.question)
  const proposed=await preview({context,provides:["稳定读数"]})
  assert.equal(proposed.review.revisit.status,"uncertain")
  assert.equal(inspect().contentHash,hash)
  console.log("临时设想仍待核验，研究库内容不变。")
  const observed=await call("note",{run:fresh.run,text:"温度保持不变的五次读数都落在约定范围内。",cue:"五次低温读数符合预先约定的范围。",
    research:{context,provides:["稳定读数"],evidence:"checked",test:"核对原始五次读数和约定阈值",
      observed:"五次均合格",links:[{id:original.id,kind:"helped",when:"据原缺口增加低温复测"}]}})
  assert.equal(observed.review.revisit.status,"candidate")
  console.log("两项都有记录。",observed.review.question)
  const feedback=await call("memory",{run:fresh.run,id:original.id})
  assert.equal(feedback.usageSample.helped,1)
  await call("note",{run:fresh.run,text:"原表采用另一仪器的温度补偿，本次核查撤回。",cue:"标定表中的补偿来自另一仪器。",
    research:{links:[{id:calibration.id,kind:"withdraws",when:"温度补偿表用错"}]}})
  const recheck=await preview({context,needs:["初始标定","稳定读数"]})
  assert.equal(recheck.review.revisit.status,"caution")
  console.log("发现更正。",recheck.review.reviewNeeded.when,"。",recheck.review.question)
  await call("stop",{run:fresh.run})
  assert(inspect().verified)
  console.log("演示完成。以上均为隔离的虚构记录。")
}finally{
  const path=realpathSync(root)
  assert.equal(dirname(path),base)
  assert.match(basename(path),/^sd-example-\w+$/)
  rmSync(path,{recursive:true,maxRetries:5,retryDelay:100})
}

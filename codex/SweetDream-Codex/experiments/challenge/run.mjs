import assert from "node:assert/strict"
import {mkdtempSync,readFileSync,realpathSync,rmSync} from "node:fs"
import {tmpdir} from "node:os"
import {dirname,join} from "node:path"
import {fit} from "./learner.mjs"
import {simulate} from "./switches.mjs"

// Load production modules only after all paths have been redirected.
async function notebook(root,questions) {
  const data=join(root,"data"), math=join(root,"math"), gap=join(root,"gap")
  Object.assign(process.env,{SWEETDREAM_DATA_DIR:data,SWEETDREAM_MATH_DIR:math,
    SWEETDREAM_GAP_DIR:gap,SWEETDREAM_GLOBAL:"0"})
  const project=await import("../../project.ts")
  assert.equal(project.data,data)
  assert.deepEqual(project.dirs,{math,gap})
  assert.equal(project.globalLibrary,false)
  const {execute}=await import("../../tools.ts")
  const call=(tool,args)=>execute("dream_"+tool,args,new AbortController().signal)
  return async question=>{
    let {run,goal}=await call("start",{question,history:"topic"})
    assert.equal(goal.notes,0)
    const signals=[]
    let priorAnomaly
    function checkPrompt(review,expected) {
      assert.equal(review.signal,expected)
      assert.ok(review.optional&&review.untrusted&&review.question.trim())
      questions[expected]??=review.question
      signals.push(expected)
    }
    async function record(research) {
      const saved=await call("note",{run,text:research.test+"。"+research.observed,
        cue:research.observed,research})
      assert.deepEqual((await call("memory",{run,id:saved.id})).research,research)
      return saved
    }
    async function measure(context,prediction,test,observed,anomaly) {
      const saved=await record({action:"challenge",context,prediction,test,observed,
        outcome:anomaly?"anomaly":"inconclusive",evidence:"tested"})
      if(!signals.length) {
        await call("stop",{run})
        const reopened=await call("start",{resume:goal.id,history:"topic"})
        assert.equal(reopened.review?.signal,saved.review?.signal)
        run=reopened.run
      }
      const result=await call("memory",{run,view:"research"})
      assert.equal(result.goal.notes,signals.length+1)
      const review=result.review, signal=review?.signal??null
      assert.equal(review.from,saved.id)
      assert.equal(signal,saved.review?.signal??null)
      if(anomaly) {
        assert.equal(review.action,"challenge")
        checkPrompt(review,priorAnomaly?"anomaly_repeat":"anomaly_check")
        if(priorAnomaly)assert.ok(review.related.includes(priorAnomaly))
        priorAnomaly=saved.id
      } else {
        assert.notEqual(signal,"anomaly_repeat")
        signals.push(signal)
      }
    }
    return {measure,record,checkPrompt,signals,stop:()=>call("stop",{run})}
  }
}

// Controlled sensor faults. Truth and error bits never enter the notebook.
async function replay(open) {
  const x3=m=>(m>>2)&1, x7=m=>(m>>6)&1
  const trials=[
    ["transient",x3,[1,0,0,0]],
    ["both",m=>x3(m)&x7(m),[0,0,0,0]],
    ["persistentFault",x3,[1,0,1,0]],
    ["either",m=>x3(m)|x7(m),[0,0,0,0]]
  ]
  const reports=[]
  for(const [name,oracle,errors] of trials) {
    const book=await open("能否继续假定灯只由一个开关控制？")
    const pairs=[]
    for(let k=0;k<2;k++) {
      const pair=[63,4095^63].map((mask,i)=>oracle(mask)^errors[2*k+i])
      pairs.push(pair.join(""))
      await book.measure("十二个开关，前六个与后六个互补","无误读时恰好亮一次",
        "互补采样第"+(k+1)+"轮","两次读数为 "+pair.join("、"),pair[0]===pair[1])
    }
    reports.push({name,pairs,signals:book.signals})
    await book.stop()
  }
  assert.deepEqual(reports[1].signals,reports[2].signals)
  return reports
}

async function propose(open,rows) {
  const book=await open("原预测 y=x 是否遗漏稳定的差异？")
  const context="整数输入 x、z", prediction="y=x"
  for(const part of [rows.slice(0,12),rows.slice(12)]) {
    const miss=part.find(([x,,y])=>x!==y)
    await book.measure(context,prediction,"核对训练批次 "+(book.signals.length+1),
      miss?"(x,z,y)="+miss.join(","):"本批符合原预测",!!miss)
  }
  // This benchmark chooses to follow a prompt. The product neither runs the
  // generator nor decides if two readings really are independent.
  const repeat=book.signals[1]==="anomaly_repeat"
  const hypothesis=repeat?fit(rows):Object.freeze(rows.every(([x,,y])=>x===y)
    ?{formula:"x",tried:0,predict:x=>x}:{formula:null,tried:0})
  const {formula,predict}=hypothesis
  if(predict)assert.ok(rows.every(([x,z,y])=>predict(x,z)===y))
  const evidence={action:repeat?"recombine":"exploit",context,evidence:"tested",test:"仅核对 25 个训练点"}
  if(!formula)Object.assign(evidence,{outcome:"blocked",
    observed:repeat?"给定算子与预算内没有精确匹配":"偏差尚未复现"})
  else {
    evidence.nextTest="独立核对未参与拟合的边界点"
    evidence.observed=formula+" 符合训练点"
    if(repeat)evidence.alternative=formula
    else evidence.outcome="inconclusive"
  }
  const {id,review}=await book.record(evidence)
  if(formula&&repeat)book.checkPrompt(review,"alternative")
  return {book,hypothesis,id}
}

async function holdout(open) {
  // Scoring side only. B and D give identical training data.
  const laws={
    A:(x,z)=>x,
    B:(x,z)=>x+x*x-z*z,
    C:(x,z)=>x+(z+1)*(z-x),
    D:(x,z)=>x+x*x-z*z+Number(Math.abs(x)>2),
    E:(x,z)=>x+Math.abs(x-z)
  }
  const grid=r=>Array.from({length:2*r+1},(_,i)=>i-r)
  const points=r=>grid(r).flatMap(x=>grid(r).map(z=>[x,z]))
  const train=points(2), plans={}
  for(const [name,law] of Object.entries(laws))
    plans[name]=await propose(open,train.map(([x,z])=>[x,z,law(x,z)]))
  assert.equal(plans.B.hypothesis.formula,plans.D.hypothesis.formula)
  // No holdout labels are computed until every proposed expression is frozen,
  // written to its own topic and read back. No second attempts after scoring.
  const test=points(3).filter(([x,z])=>Math.max(Math.abs(x),Math.abs(z))===3)
  const results=[]
  for(const [name,{book,hypothesis,id}] of Object.entries(plans)) {
    const {predict,formula,tried}=hypothesis
    const guesses=test.map(([x,z])=>predict?.(x,z))
    const truth=test.map(([x,z])=>laws[name](x,z))
    const baseline=truth.filter((y,i)=>test[i][0]===y).length
    const correct=predict?truth.filter((y,i)=>guesses[i]===y).length:null
    const miss=truth.findIndex((y,i)=>guesses[i]!==y)
    const counterexample=predict&&miss>=0?[...test[miss],guesses[miss],truth[miss]]:null
    if(predict) {
      const {review}=await book.record({action:"challenge",prediction:formula,
        test:"只评一次留出点",observed:"符合 "+correct+"/"+test.length+
          (counterexample?"，首例 x,z,预测,观察为 "+counterexample.join(","):""),
        evidence:"tested",outcome:counterexample?"counterexample":"progress",
        links:[{id,kind:counterexample?"refutes":"checkedOnly",when:"将候选外推到未参与拟合的整数点"}]})
      if(counterexample)book.checkPrompt(review,"correction")
    }
    await book.stop()
    results.push({name,signals:book.signals,formula,tried,baseline,correct,counterexample})
  }
  return {train:train.length,heldOut:test.length,results}
}

const parent=realpathSync.native(tmpdir())
const root=mkdtempSync(join(parent,"sweetdream-challenge-"))
try {
  const questions={}, open=await notebook(root,questions)
  const switches=simulate()
  assert.equal(switches.majorityPassingInputs,4096)
  for(const {pairs,flags} of switches.cells)assert.ok(pairs.repeated<=flags.complement)
  const result={switches,questions,replay:await replay(open),holdout:await holdout(open)}
  if(process.argv.includes("--check")) {
    assert.deepEqual(result,JSON.parse(readFileSync(new URL("result.json",import.meta.url),"utf8")))
    console.log("开关、研究提示与留出预测均与记录相符。")
  } else console.log(JSON.stringify(result,null,2))
} finally {
  assert.equal(realpathSync.native(root),root)
  assert.equal(dirname(root),parent)
  rmSync(root,{recursive:true,force:true,maxRetries:4})
}

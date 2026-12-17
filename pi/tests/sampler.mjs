import { strict as assert } from "node:assert"
import { createHash } from "node:crypto"
import { readFileSync, mkdtempSync, mkdirSync, writeFileSync, rmSync, linkSync } from "node:fs"
import { join } from "node:path"
import { tmpdir } from "node:os"
import { pick } from "../sampler.ts"

const dir=mkdtempSync(join(tmpdir(),"tmp-"))
function verify(folder,round){
  const parts=Object.values(round)
  assert.equal(new Set(parts.map(p=>p.title)).size,3)
  for(const p of parts){
    const raw=readFileSync(join(folder,p.title+".md"))
    assert.equal(createHash("sha256").update(raw).digest("hex"),p.hash)
    const lines=raw.toString().replace(/^\uFEFF/,"").split(/\r?\n/)
    assert.equal(lines.slice(p.from-1,p.to).join("\n"),p.text)
    assert(p.text.length<= (p===round.q?1000:1600))
    if(p===round.q) assert.match(lines[p.from-2],/^>\s*\[!question\]/i)
  }
  assert.doesNotMatch(round.q.text,/\[\[|!question|answer|hint|solution/)
}
try{
  const put=(file,text)=>writeFileSync(join(dir,file+".md"),text)
  const method="---\ntags:\n - math\n - tool_idea\n---\nMethod: Exchange the order of the double sum over positive integers."
  const question="> [!question] Keep this title out of the excerpt\n> Prove the double sum identity over positive integers.\n> Assume that all terms are nonnegative.\n\nThe solution is for instructors only."
  put("method-card",method)
  put("application-source","Start from a recursive construction of the positive integers.")
  put("answer-in-excerpt",question.replace("The solution is for instructors only.","> The answer is immediate").replace("\n\n> The answer","\n> The answer"))
  put("untrusted-content",question+"\napi_key=unsafe")
  put("external-link",question.replace("identity","[[other-note]]"))
  put("image",question.replace("identity","![[image.png]]"))
  put("commentary","> [!question]\n> \u56de\u5230\u201c\u95ee\u98981\u201d\uff0c\u6211\u4eec\u53d1\u73b0\uff0c\u5982\u679c\u80fd\u8bc1\u660e\u5b9a\u7406\uff0c\u8fd9\u4fbf\u610f\u5473\u7740\u7ed3\u8bba\u6210\u7acb\u3002")
  put("control-character",question.replace("identity","\x1b"))
  put("oversized-note",question+"x".repeat(300000))
  mkdirSync(join(dir,"ignore"))
  writeFileSync(join(dir,"ignore","nested-question.md"),question)
  try{linkSync(join(dir,"ignore","nested-question.md"),join(dir,"hard-link.md"))}
  catch(e){if(e.code!=="EPERM") throw e; console.log("Hard links are unavailable on this system; skipped the link fixture.")}
  assert.throws(()=>pick(dir,[],0),/Could not find two independent source notes and a separate question/)
  put("commentary","")
  assert.throws(()=>pick(dir,[],0),/question/)
  for(const f of ["answer-in-excerpt","external-link","image"]) put(f,"")
  put("held-out-question",question.replace(/\n/g,"\r\n"))
  put("leaking-method",method+" [[held-out-question|multiple-solutions]]")
  put("duplicate-question","> Prove the double sum identity over positive integers.\n> Assume that all terms are nonnegative.")
  for(let n=0;n<10;n++){
    const r=pick(dir,[],n)
    assert.deepEqual(r,pick(dir,[],n))
    assert.deepEqual(Object.values(r).map(p=>p.title),["method-card","application-source","held-out-question"])
    assert.equal(r.q.text,question.split("\n").slice(1,3).join("\n"))
    verify(dir,r)
  }
  put("held-out-question",question.replace("positive integers","natural numbers"))
  assert.match(pick(dir,[],0).q.text,/natural numbers/)
  put("held-out-question",question+"\npassword=private")
  assert.throws(()=>pick(dir,[],0),/question/)
  put("held-out-question",question)
  put("unselected-method",method+" Apply monotone convergence to nonnegative terms.")
  assert.equal(pick(dir,["method-card"],1).a.title,"unselected-method")
  console.log("Passed synthetic collection isolation, line numbers, file hashes, replay and recency tests.")
} finally {
  rmSync(dir,{recursive:true,force:true})
}
if(process.argv[2]){
  const root=process.argv[2], recent=[]
  for(let seed=0;seed<10;seed++){
    const r=pick(root,recent,seed)
    verify(root,r)
    assert(!Object.values(r).some(p=>recent.includes(p.title)))
    recent.push(r.a.title,r.b.title,r.q.title)
    console.log(seed,r.a.title,r.b.title,r.q.title)
  }
}


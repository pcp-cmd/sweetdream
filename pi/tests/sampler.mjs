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
  assert.doesNotMatch(round.q.text,/\[\[|!question|答案|提示|思路/)
}
try{
  const put=(file,text)=>writeFileSync(join(dir,file+".md"),text)
  const method="---\ntags:\n - math\n - tool_idea\n---\n方法：对正整数的双重求和，交换次序。"
  const question="> [!question] 问题：不暴露标题\n> 证明正整数上的双重求和恒等式。\n> 假设所有项非负。\n\n解析只供老师看"
  put("方法卡",method)
  put("应用来源","从正整数集合的递归构造出发来考虑。")
  put("泄题题目",question.replace("解析只供老师看","> 答案是显然成立").replace("\n\n> 答案","\n> 答案"))
  put("内容不可信",question+"\napi_key=unsafe")
  put("外部链接",question.replace("恒等式","[[其他笔记]]"))
  put("图片",question.replace("恒等式","![[图.png]]"))
  put("讨论","> [!question]\n> 回到“问题1”，我们发现，如果能证明定理，这便意味着结论成立。")
  put("空白",question.replace("恒等式","\x1b"))
  put("大文件",question+"x".repeat(300000))
  mkdirSync(join(dir,"ignore"))
  writeFileSync(join(dir,"ignore","子题.md"),question)
  try{linkSync(join(dir,"ignore","子题.md"),join(dir,"硬链接.md"))}
  catch(e){if(e.code!=="EPERM") throw e; console.log("跳过硬链接创建，当前系统不允许。")}
  assert.throws(()=>pick(dir,[],0),/三篇笔记/)
  put("讨论","")
  assert.throws(()=>pick(dir,[],0),/question/)
  for(const f of ["泄题题目","外部链接","图片"]) put(f,"")
  put("留出题",question.replace(/\n/g,"\r\n"))
  put("泄题方法",method+" [[留出题|一题多解]]")
  put("重复题面","> 证明正整数上的双重求和恒等式。\n> 假设所有项非负。")
  for(let n=0;n<10;n++){
    const r=pick(dir,[],n)
    assert.deepEqual(r,pick(dir,[],n))
    assert.deepEqual(Object.values(r).map(p=>p.title),["方法卡","应用来源","留出题"])
    assert.equal(r.q.text,question.split("\n").slice(1,3).join("\n"))
    verify(dir,r)
  }
  put("留出题",question.replace("正整数","自然数"))
  assert.match(pick(dir,[],0).q.text,/自然数/)
  put("留出题",question+"\npassword=private")
  assert.throws(()=>pick(dir,[],0),/question/)
  put("留出题",question)
  put("未选方法",method+" 非负项可用单调收敛。")
  assert.equal(pick(dir,["方法卡"],1).a.title,"未选方法")
  console.log("合成库的隔离、行号、整文件哈希、重放与最近使用测试通过。")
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


import {test,after} from "node:test"
import assert from "node:assert/strict"
import {join,dirname} from "node:path"
import {tmpdir} from "node:os"
import {mkdtempSync,rmSync,readFileSync,appendFileSync,mkdirSync,writeFileSync} from "node:fs"

const base=mkdtempSync(join(tmpdir(),"sd-index-"))
after(()=>{assert.equal(dirname(base),tmpdir());rmSync(base,{recursive:true,force:true,maxRetries:4})})
process.env.SWEETDREAM_DATA_DIR=base
process.env.SWEETDREAM_GLOBAL="1"
const {execute}=await import("../tools.ts")
const {inventory,receiveCaptions}=await import("../library.mjs")
const local=(name,args={})=>execute("dream_"+name,args,new AbortController().signal)
test("only an existing local directory is offered in permitted scopes, with no search or reading",async()=>{
  const start=history=>local("start",{question:"资料入口",history})
  assert.equal((await start("project")).dirs.catalog,undefined)
  const entry=join(base,"catalog","current","_index.md")
  mkdirSync(dirname(entry),{recursive:true})
  writeFileSync(entry,"只给出位置，不注入这句原文")
  for(const history of ["guide","project","topic","off"]){
    const result=await start(history)
    assert.equal(result.dirs.catalog,["guide","project"].includes(history)?entry:undefined)
    assert.ok(!JSON.stringify(result).includes("只给出位置"))
  }
})
test("index is optional, paginated, includes earliest notes, preserves old sources and ignores a heading before body",async()=>{
  const {goal,run}=await local("start",{question:"第一组"})
  const text="# 题名\n\n第一次选择后，第二次选择改变了前一处。"
  const entry=await local("note",{run,text})
  const original=readFileSync(entry.path)
  for(let i=1;i<43;i++)await local("note",{run,text:"第 "+i+" 条正文",cue:"第 "+i+" 次观察保留了先前的选择。"})
  const read=cursor=>local("memory",{run,cursor,view:"index"})
  const first=await read(0),mid=await read(first.next),end=await read(mid.next)
  assert.equal(end.next,null)
  assert.equal(new Set([...first.items,...mid.items,...end.items].map(x=>x.id)).size,43)
  assert.equal(end.items[2].id,entry.id)
  assert.equal(end.items[2].hint,text.split("\n").at(-1))
  await assert.rejects(read(-1)); await assert.rejects(read(0.5))
  await assert.rejects(local("memory",{run,cursor:1}))
  const before=inventory(),{id,hash}=before.notes[0]
  const card={id,hash,summary:"两次按位置选择的代表发生了变化，未得到共同代表。",revision:1}
  assert.equal(receiveCaptions([card]),1)
  assert.equal(receiveCaptions([card]),0)
  assert.throws(()=>receiveCaptions([{...card,summary:"冲突"}]))
  assert.throws(()=>receiveCaptions([{...card,revision:2,hash:"0".repeat(64)}]))
  assert.throws(()=>receiveCaptions([{...card,revision:2,summary:"甲\n乙"}]))
  const correction={...card,revision:2,summary:"逐个选择时，第二次选择改变了第一次保住的位置。"}
  assert.throws(()=>receiveCaptions([correction,{...card,id:before.notes[1].id}]))
  const old=await local("memory",{topic:goal.id,view:"index",cursor:40})
  assert.equal(old.items[2].hint,card.summary)
  assert.equal(receiveCaptions([correction]),1)
  assert.equal(receiveCaptions([card]),0)
  assert.equal((await read(40)).items[2].hint,correction.summary)
  const revised=await local("memory",{run,view:"index",query:"第二次选择改变了第一次",range:"memory"})
  assert.equal(revised.items[0].id,entry.id)
  const preview=await local("memory",{run,view:"research",focus:{method:"逐个选择"}})
  assert.equal(preview.review.signal,"legacy_match")
  assert.equal(preview.review.related[0],entry.id)
  assert.deepEqual(before.notes,inventory().notes)
  assert.deepEqual(before.studies,inventory().studies)
  assert.deepEqual(readFileSync(entry.path),original)
  const {run:blocked}=await local("start",{history:"off"})
  await assert.rejects(local("memory",{run:blocked,view:"index"}))
  const second=await local("start",{question:"第二组"})
  assert.equal((await local("memory",{run:second.run,view:"index"})).items.length,0)
  appendFileSync(entry.path,"故意改动")
  const changed=(await read(40)).items[2]
  assert.equal(changed.unavailable,true)
  assert.equal(changed.hint,undefined)
})

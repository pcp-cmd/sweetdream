import assert from "node:assert/strict"
import {createHash} from "node:crypto"
import {evidenceBook,readCitationDraft,readChecked,CitationIssue} from "../evidence.ts"
import {studyStreamOptions} from "../model.ts"
function doc(kind,text){
 const hash=createHash("sha256").update(text).digest("hex")
 return {kind,id:kind+"-"+hash.slice(0,16)+"-7",text,from:7,path:kind+".md",hash}
}
const gap=doc("gap","核对 x ≠ y，f:\\mathbb{R} \\to U，K ⊄ I。")
const math=doc("math","严格区分 x² 与 x2。\n\n"+"重复测试𐀀并保留非基本平面字符。".repeat(8))
const docs=[gap,math]
const book=evidenceBook(docs,{round:20})
const body={route:"合成测试",argument:"f:\\mathbb{R} \\to U，x² ≠ x2。",obstacle:"需复核。"}
const draft=book.draft({...body,citations:[{id:"不应记录的回复"}],untrusted:"不应记录的回复"})
assert.deepEqual(readCitationDraft(draft).body,body)
assert(!JSON.stringify(draft).includes("不应记录"))
book.available()
const passages=book.input.passages
const shape=book.shape(),repair=book.shape(true)
assert.deepEqual(repair.schema.required,["citations"])
assert.deepEqual(shape.schema.properties.citations.items.properties.id.enum,passages.map(p=>p.id))
const payload=studyStreamOptions("high",shape).onPayload({text:{}},{api:"openai-responses"})
assert(payload.text.format.strict)
assert.deepEqual(payload.text.format.schema,shape.schema)
for(const p of passages){
 const d=docs.find(d=>p.sourceId===d.id)
 assert.equal(p.quote,d.text.slice(p.offset,p.offset+p.quote.length))
 assert.equal(p.from,d.from+d.text.slice(0,p.offset).split("\n").length-1)
 assert(!p.quote.includes("\n\n"))
 assert(!p.quote.includes("�"))
 assert(Array.from(p.quote).length>=8&&p.quote.length<=160)
}
const ids=docs.map(d=>({id:passages.find(p=>p.sourceId===d.id).id}))
const checked=book.resolve(draft,{...body,citations:ids})
const attempt=book.resumeChecked(readChecked(JSON.parse(JSON.stringify(checked))))
assert.equal(attempt.argument,body.argument)
assert.equal(attempt.citations[0].quote,gap.text)
for(const [citations,code] of [
 [ids.slice(1),"missing_gap"],[ids.slice(0,1),"missing_math"],[[],"count"],
 [[ids[0],...ids],"duplicate"],[[{id:"foreign"},ids[1]],"selector"],
 [[{id:ids[0].id,quote:gap.text.replace("≠","=")},ids[1]],"shape"]
]){
 assert.throws(()=>book.resolve(draft,{citations}),e=>e instanceof CitationIssue&&e.issue.code===code)
}
assert.throws(()=>book.resolve(draft,{citations:ids,argument:"伪造推导"},true),/编号/)
const other=evidenceBook(docs,{round:21})
assert.throws(()=>other.resumeDraft(draft),/研究范围/)
assert.throws(()=>other.resolve(other.draft(body),{citations:ids}),/本轮/)
assert.throws(()=>other.resumeChecked(checked),/证据断点/)
assert.throws(()=>book.resumeDraft({...draft,body:{...body,argument:"篡改"}}),/研究范围/)
const legacy=structuredClone(checked)
delete legacy.seal
for(const c of legacy.attempt.citations){delete c.offset;delete c.from}
assert.deepEqual(book.resumeChecked(readChecked(legacy)),legacy.attempt)
for(const [index,token,change] of [[0,"≠","="],[0,"⊄","⊆"],[0," ",""],[1,"x²","x2"]]){
 const spoof=structuredClone(legacy)
 spoof.attempt.citations[index].quote=spoof.attempt.citations[index].quote.replace(token,change)
 assert.throws(()=>book.resumeChecked(readChecked(spoof)),/研究范围/)
}
assert.throws(()=>book.draft({...body,argument:"cookie: test-only"}),/试证正文/)
assert.throws(()=>evidenceBook([doc("math","短句\n\n短句")],{}).available(),/安全片段/)
console.log("通过：当前编号枚举、数学符号/空格/来源逐字校验、禁止跨空白拼引文、数字与双字节符号、跨轮/篡改拒绝、旧断点兼容。")

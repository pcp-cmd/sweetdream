import assert from "node:assert/strict"
import {createHash} from "node:crypto"
import {evidenceBook,readCitationDraft,readChecked,CitationIssue} from "../evidence.ts"
import {studyStreamOptions} from "../model.ts"
function doc(kind,text){
 const hash=createHash("sha256").update(text).digest("hex")
 return {kind,id:kind+"-"+hash.slice(0,16)+"-7",text,from:7,path:kind+".md",hash}
}
const gap=doc("gap","Check x ≠ y, f:\\mathbb{R} \\to U, and K ⊄ I.")
const math=doc("math","Distinguish x² from x2.\n\n"+"Repeat 𐀀 to check code points outside the Basic Multilingual Plane.".repeat(8))
const docs=[gap,math]
const book=evidenceBook(docs,{round:20})
const body={route:"Synthetic test",argument:"f:\\mathbb{R} \\to U, x² ≠ x2.",obstacle:"Needs review."}
const draft=book.draft({...body,citations:[{id:"Response that must not be saved"}],untrusted:"Response that must not be saved"})
assert.deepEqual(readCitationDraft(draft).body,body)
assert(!JSON.stringify(draft).includes("must not be saved"))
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
assert.throws(()=>book.resolve(draft,{citations:ids,argument:"fabricated argument"},true),/passage IDs/)
const other=evidenceBook(docs,{round:21})
assert.throws(()=>other.resumeDraft(draft),/The excerpt, source, or scope changed/)
assert.throws(()=>other.resolve(other.draft(body),{citations:ids}),/from this round/)
assert.throws(()=>other.resumeChecked(checked),/evidence checkpoint is damaged/)
assert.throws(()=>book.resumeDraft({...draft,body:{...body,argument:"altered draft"}}),/The excerpt, source, or scope changed/)
const legacy=structuredClone(checked)
delete legacy.seal
for(const c of legacy.attempt.citations){delete c.offset;delete c.from}
assert.deepEqual(book.resumeChecked(readChecked(legacy)),legacy.attempt)
for(const [index,token,change] of [[0,"≠","="],[0,"⊄","⊆"],[0," ",""],[1,"x²","x2"]]){
 const spoof=structuredClone(legacy)
 spoof.attempt.citations[index].quote=spoof.attempt.citations[index].quote.replace(token,change)
 assert.throws(()=>book.resumeChecked(readChecked(spoof)),/The excerpt, source, or scope changed/)
}
assert.throws(()=>book.draft({...body,argument:"cookie: test-only"}),/The argument is missing, too long, or contains unsupported content/)
assert.throws(()=>evidenceBook([doc("math","Tiny\n\nTiny")],{}).available(),/No safe exact excerpts/)
console.log("Passed: current passage IDs, exact notation and white space, no joining across omitted text, Unicode, refusal for spoofed or older rounds, and legacy checkpoints.")

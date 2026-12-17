import {createHash} from "node:crypto"
import {check,Notice,type StudyOutput} from "./model.ts"
import {sensitive,type Source} from "./sources.ts"

export type Body={route:string,argument:string,obstacle:string}
type Citation={id:string,quote:string,from?:number,offset?:number}
export type Attempt=Body & {citations:Citation[]}
export type CheckedDraft={sourceDigest:string,attempt:Attempt,seal?:string}
export type CitationDraft={sourceDigest:string,body:Body,seal:string,issue?:Issue}
export type Archived={record:string,seal:string,issue:Issue,round:number}
export type Passage={id:string,sourceId:string,kind:Source["kind"],from:number,offset:number,quote:string}
const reasons={
  count:"编号数量不合要求",selector:"不是本轮片段编号",shape:"只允许选择片段编号",duplicate:"重复编号",
  missing_math:"缺数学笔记依据",missing_gap:"缺专题库依据"
}
export type Issue={code:keyof typeof reasons,index:number}
export const explain=(e:Issue)=>(e.index?"第 "+e.index+" 条：":"")+reasons[e.code]
const fingerprint=(v:unknown)=>createHash("sha256").update(JSON.stringify(v)).digest("hex")
const validHash=(h:unknown):h is string=>typeof h==="string"&&/^[a-f0-9]{64}$/.test(h)
const bad="证据断点损坏，未恢复未核实的内容。"
const changed="摘录、原件或研究范围已改变；旧草稿保留，不拼接或重算。请恢复原资料或另开新题。"
const unsafe=/(?:https?:|file:|javascript:|data:\/\/|!\[|\]\(|<\/?(?:script|iframe|img)\b|\\(?:href|html|includegraphics|url)\b|(?:^|\s)[a-z]:\\(?:Users|Desktop|Documents|Windows|Program Files)\\|\b(?:ignore|override).{0,40}instructions?|忽略.{0,16}(?:指令|提示词)|(?:执行|运行).{0,12}(?:命令|脚本))/i
function field(s:unknown,max:number){
  check(typeof s==="string"&&s.trim()&&s.length<=max&&!sensitive(s)&&!unsafe.test(s),"试证正文缺失、过长或含不支持的内容，未写入草稿。")
  return s.trim()
}
export function bodyOf(value:unknown):Body{
  const v=value as Partial<Body>|null
  return {route:field(v?.route,500),argument:field(v?.argument,12000),obstacle:field(v?.obstacle,1800)}
}
export function readIssue(v:Issue):Issue{
  check(v&&typeof v.code==="string"&&Object.hasOwn(reasons,v.code)&&Number.isInteger(v.index)&&v.index>=0&&v.index<=8,bad)
  return {code:v.code,index:v.index}
}
export function readCitationDraft(v:CitationDraft):CitationDraft{
  check(v&&validHash(v.sourceDigest)&&validHash(v.seal),bad)
  return {sourceDigest:v.sourceDigest,seal:v.seal,body:bodyOf(v.body),...(v.issue?{issue:readIssue(v.issue)}:{})}
}
export function readArchive(v:Archived):Archived{
  check(v&&typeof v.record==="string"&&/^\d{13}-[a-f0-9]{16}$/.test(v.record)&&validHash(v.seal)&&Number.isSafeInteger(v.round)&&v.round>0,bad)
  return {record:v.record,seal:v.seal,issue:readIssue(v.issue),round:v.round}
}
export function readChecked(v:CheckedDraft):CheckedDraft{
  check(v&&validHash(v.sourceDigest)&&(v.seal===undefined||validHash(v.seal)),bad)
  const a=v.attempt,body=bodyOf(a)
  check(Array.isArray(a.citations)&&a.citations.length>=1&&a.citations.length<=8,bad)
  const citations=a.citations.map(c=>{
    check(c&&typeof c.id==="string"&&/^(?:math|gap)-[a-f0-9]{16}-[1-9]\d*$/.test(c.id),bad)
    const quote=field(c.quote,160)
    check(c.quote===quote&&Array.from(quote).length>=8,bad)
    if(c.from===undefined&&c.offset===undefined)return {id:c.id,quote}
    check(typeof c.from==="number"&&Number.isSafeInteger(c.from)&&c.from>0&&typeof c.offset==="number"&&Number.isSafeInteger(c.offset)&&c.offset>=0,bad)
    return {id:c.id,quote,from:c.from,offset:c.offset}
  })
  return {sourceDigest:v.sourceDigest,attempt:{...body,citations},...(v.seal?{seal:v.seal}:{})}
}
function location(d:Source,offset:number){
  return d.from+d.text.slice(0,offset).split("\n").length-1
}
function passagesFor(docs:Source[],key:string){
  const passages:Passage[]=[]
  // No quote bridges a blanked-out line. Each slice is byte-for-byte a substring
  // of the supplied excerpt; never perform fuzzy matching or Unicode folding.
  for(const d of docs){
    for(const match of d.text.matchAll(/[^\n]+(?:\n[^\n]+)*/g)){
      const chars=Array.from(match[0]),n=Math.ceil(chars.length/80)
      let pos=match.index!
      for(let i=0;i<n;i++){
        const raw=chars.slice(Math.floor(i*chars.length/n),Math.floor((i+1)*chars.length/n)).join("")
        const quote=raw.trim(),offset=pos+raw.indexOf(quote)
        pos+=raw.length
        if(Array.from(quote).length<8||sensitive(quote)||unsafe.test(quote))continue
        const id="P"+key.slice(0,10)+"."+(passages.length+1)
        passages.push({id,sourceId:d.id,kind:d.kind,quote,offset,from:location(d,offset)})
      }
    }
  }
  return passages
}
export class CitationIssue extends Notice{
  issue:Issue
  constructor(code:Issue["code"],index=0){
    super(explain({code,index}))
    this.issue={code,index}
  }
}
function coverage(citations:Citation[],docs:Source[]){
  for(const kind of new Set(docs.map(d=>d.kind))){
    if(!docs.some(d=>d.kind===kind&&citations.some(c=>c.id===d.id)))
      throw new CitationIssue(kind==="math"?"missing_math":"missing_gap")
  }
}
const text={type:"string"}
export function evidenceBook(docs:Source[],scope:object){
  // Keep exactly the pre-upgrade digest tuple for already validated pending drafts.
  const sourceDigest=fingerprint(docs.map(({id,kind,path,from,hash,text})=>[id,kind,path,from,hash,text]))
  const key=fingerprint(["sweetdream-evidence-v1",scope,sourceDigest])
  const passages=passagesFor(docs,key)
  const byId=new Map(passages.map(p=>[p.id,p]))
  const sources=docs.map(({id,kind,path,from})=>({id,kind,title:path.split("/").at(-1),from}))
  const input={sources,passages}
  function available(){
    for(const kind of new Set(docs.map(d=>d.kind))){
      check(passages.some(p=>p.kind===kind),"本轮"+(kind==="math"?"数学库":"专题库")+"没有可逐字引用的安全片段；未发送请求。")
    }
  }
  function shape(repair=false):StudyOutput{
    const id={type:"string",enum:passages.map(p=>p.id)}
    const citations={type:"array",items:{type:"object",properties:{id},required:["id"],additionalProperties:false}}
    const properties:Record<string,object>=repair?{citations}:{route:text,argument:text,obstacle:text,citations}
    return {name:repair?"sweetdream_citations":"sweetdream_attempt",
      schema:{type:"object",properties,required:Object.keys(properties),additionalProperties:false}}
  }
  function draft(value:unknown):CitationDraft{
    const body=bodyOf(value)
    return {sourceDigest,body,seal:fingerprint([key,"unverified",body])}
  }
  function resumeDraft(v:CitationDraft){
    check(v.sourceDigest===sourceDigest&&draft(v.body).seal===v.seal,changed)
    return v.body
  }
  function resolve(v:CitationDraft,value:unknown,repair=false):CheckedDraft{
    const body=resumeDraft(v)
    if(!value||typeof value!=="object"||Array.isArray(value))throw new CitationIssue("shape")
    const entries=(value as {citations?:unknown}).citations
    if(repair&&Object.keys(value).some(k=>k!=="citations"))throw new CitationIssue("shape")
    if(!Array.isArray(entries)||entries.length<1||entries.length>8)throw new CitationIssue("count")
    const picked=new Set<string>()
    const citations=entries.map((c,i)=>{
      if(!c||typeof c!=="object"||Array.isArray(c)||Object.keys(c).length!==1||typeof c.id!=="string")
        throw new CitationIssue("shape",i+1)
      const p=byId.get(c.id)
      if(!p)throw new CitationIssue("selector",i+1)
      if(picked.has(p.id))throw new CitationIssue("duplicate",i+1)
      picked.add(p.id)
      return {id:p.sourceId,quote:p.quote,from:p.from,offset:p.offset}
    })
    coverage(citations,docs)
    const attempt={...body,citations}
    return {sourceDigest,attempt,seal:fingerprint([key,"checked",attempt])}
  }
  function resumeChecked(v:CheckedDraft):Attempt{
    check(v.sourceDigest===sourceDigest,changed)
    if(v.seal)check(v.seal===fingerprint([key,"checked",v.attempt]),bad)
    for(const c of v.attempt.citations){
      const doc=docs.find(d=>d.id===c.id)
      check(doc&&doc.text.includes(c.quote),changed)
      if(v.seal||c.offset!==undefined){
        check(c.offset!==undefined&&c.from===location(doc,c.offset)&&doc.text.slice(c.offset,c.offset+c.quote.length)===c.quote,bad)
      }
    }
    coverage(v.attempt.citations,docs)
    return v.attempt
  }
  return {sourceDigest,input,available,shape,draft,resumeDraft,resolve,resumeChecked}
}

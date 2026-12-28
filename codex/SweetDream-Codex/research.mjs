// Optional research observations, attached to an immutable local note. The lookup
// table is a projection only: its contents can be regenerated from hashed documents.
import {ToolError} from "./stdio.ts"
import {invalid} from "./validation.ts"
import {clean} from "./notes.ts"

export const actions=["exploit","explore","challenge","reframe","transfer","recombine"]
const relations=["depends","supports","refutes","extends","case","equivalent","blocks","revisit",
  "analogy","corrects","withdraws","helped","unhelpful","checkedOnly"]
export const cautions=["corrects","withdraws","refutes"]
const choice=(values,description)=>({type:"string",enum:values,description})
const line=(description,maxLength=96)=>({type:"string",minLength:1,maxLength,description})
const lines=description=>({type:"array",minItems:1,maxItems:6,items:line(description)})
const record=(properties,required=[])=>({type:"object",properties,required,additionalProperties:false,minProperties:1})
const common={
  context:line("本次对象、量词和版本。区分同名条件的不同语境。"),
  method:line("实际方法，不限制将来用途。"),
  blocker:line("具体障碍或仍不能解释的差异。"),
  premises:lines("共同使用的前提，每项写一条。"),
  needs:lines("缺少的条件，同时需要的写在同一组。"),
  provides:lines("本次得到或试探的条件，沿用原词。匹配仅提示复核。"),
  prediction:line("原假设的可检验预期。",160),
  observed:line("实际观察，注明限制。",160),
  outcome:choice(["progress","blocked","counterexample","anomaly","inconclusive"],"本次结果或尚未定论。")
}
export const focusSchema={...record({...common,
  phrases:lines("临时查找的旧称、异述或关系原词，仅作字面线索，不参加条件推导。"),
  against:line("指定一条本题旧笔记作对照，不要求措辞相同。保留原词，不推断等价。",100)
}),description:"仅用于本次研究回看。临时提出条件、障碍或预期，不写入笔记或断点。"}
export const researchSchema={...record({...common,
  action:choice(actions,"可选研究动作。新方法直接写 method。"),
  evidence:choice(["idea","conditional","tested","checked"],"作者注明的证据。实验或已核都需写 test 和 observed，工具不判定证明。"),
  test:line("已经做过的核查及依据。",160),
  alternative:line("新的候选解释或不同表达。",160),
  nextTest:line("还没做的区分性检验。",160),
  minutes:{type:"integer",minimum:1,maximum:10000000,description:"可选的实测耗时，不估填。"},
  links:{type:"array",minItems:1,maxItems:12,items:record({
    id:line("允许访问的原笔记编号，会一并写入 refs。",100),
    kind:choice(relations,"本条与原笔记的关系。helped、unhelpful 和 checkedOnly 是实际使用反馈。"),
    when:line("关系成立的条件或当时的限制。")
  },["id","kind"])}
}),description:"有复用价值才随正文记录，可只写一两项。研究事实与证据，不记录内部推理。"}

export function validateResearch(value,preview=false) {
  const schema=preview?focusSchema:researchSchema
  if(!value || typeof value!=="object"||Array.isArray(value)||!Object.keys(value).length||invalid(schema,value))
    throw new ToolError("请核对研究记录的字段和长度。")
  function safe(x){
    if(typeof x==="string"){
      if(x!==x.trim()||/[\p{Cc}\p{Cs}\p{Zl}\p{Zp}]/u.test(x))throw new ToolError("研究条目应为无首尾空白的单行文本。")
      clean(x)
    }else if(x&&typeof x==="object")Object.values(x).forEach(safe)
  }
  safe(value)
  if(value.against&&!/^m-[a-f0-9-]{36}$/.test(value.against))throw new ToolError("请指定本题笔记编号。")
  for(const k of ["premises","needs","provides","phrases"])
    if(value[k]&&new Set(value[k]).size!==value[k].length)throw new ToolError("同组条件请勿重复。")
  if(value.needs?.some(k=>value.provides?.includes(k)))throw new ToolError("同一条件不能同时标成缺少和已给。")
  if(["checked","tested"].includes(value.evidence)&&(!value.test||!value.observed))
    throw new ToolError("请补充已经做过的核查和实际观察，或保留待核状态。")
  const seen=new Set()
  for(const {id,kind} of value.links??[]){
    if(!/^m-[a-f0-9-]{36}$/.test(id))throw new ToolError("研究关系需要本机笔记编号。")
    const key=(["helped","unhelpful","checkedOnly"].includes(kind)?"use":kind)+id
    if(seen.has(key))throw new ToolError("研究关系重复或同次使用反馈冲突。")
    seen.add(key)
  }
  return value
}

export const keyed=db=>!!db.prepare("SELECT 1 FROM sqlite_schema WHERE type='table' AND name='research_keys'").get()
// Context is part of the index prefix. A hundred matching names from other
// settings cannot crowd the one applicable record out of the bounded window.
const scoped=new Set(["method","blocker","premises","needs","provides","prediction"])
export const partition=(axis,r)=>scoped.has(axis)?r?.context??"":""
function createIndex(db){
  db.exec(`CREATE TABLE IF NOT EXISTS research_keys(
    topic TEXT NOT NULL REFERENCES topics(id),axis TEXT NOT NULL,value TEXT NOT NULL,
    context TEXT NOT NULL,created INTEGER NOT NULL,note TEXT NOT NULL REFERENCES notes(id),PRIMARY KEY(note,axis,value));
    CREATE INDEX IF NOT EXISTS research_lookup ON research_keys(topic,axis,value,context,created);
    CREATE INDEX IF NOT EXISTS notes_chronology ON notes(topic,created);`)
}
function keys(r){
  const out=[["recent",""]]
  for(const axis of ["method","blocker","action","prediction"])if(r[axis])out.push([axis,r[axis]])
  for(const axis of ["premises","needs","provides"])for(const v of r[axis]??[])out.push([axis,v])
  for(const edge of r.links??[])out.push([edge.kind,edge.id])
  return out
}
function insertKeys(put,row,value){
  for(const [axis,v] of keys(value))put.run(row.topic,axis,v,partition(axis,value),row.created,row.id)
}
const writer=db=>db.prepare("INSERT INTO research_keys(topic,axis,value,context,created,note) VALUES(?,?,?,?,?,?)")
export function indexResearch(db,id,value){
  if(!keyed(db))createIndex(db)
  const row=db.prepare("SELECT id,topic,created FROM notes WHERE id=?").get(id)
  insertKeys(writer(db),row,value)
}

// Audit compares every key with the source document. It never treats a missing
// index as evidence that there are no older failures.
export function researchAudit(db,rebuild=false){
  if(rebuild){
    createIndex(db)
    db.exec("DELETE FROM research_keys")
  }
  const has=keyed(db),put=rebuild?writer(db):null
  const query=has?db.prepare("SELECT axis,value,context,created,topic FROM research_keys WHERE note=?"):null
  const totals={records:0,keys:0,links:0}
  const bad=()=>{throw new ToolError("研究索引与笔记不一致。请核对本机备份或使用 --storage reindex。")}
  return {
    check(r,meta){
      if(meta.research===undefined)return
      const value=validateResearch(meta.research)
      if(!has)bad()
      if(value.links?.some(edge=>!meta.refs.includes(edge.id)))bad()
      if(put)insertKeys(put,r,value)
      const actual=query.all(r.id)
      const expected=keys(value)
      if(actual.length!==expected.length||actual.some(x=>x.created!==r.created||x.topic!==r.topic||
          x.context!==partition(x.axis,value)||!expected.some(([a,v])=>x.axis===a&&x.value===v)))bad()
      totals.records++
      totals.keys+=actual.length
      totals.links+=value.links?.length??0
    },
    result(){
      if(has&&db.prepare("SELECT count(*) AS n FROM research_keys").get().n!==totals.keys)bad()
      return totals.records?{research:totals}:{}
    }
  }
}

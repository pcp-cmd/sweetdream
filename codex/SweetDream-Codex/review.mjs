import {questions,proof} from "./questions.mjs"
import app from "./package.json" with {type:"json"}
// Read-only suggestions. No external sources, state transitions or proofs.
import {noteHint} from "./notes.ts"
import {present,catalogPage} from "./recall.ts"
import {cautions,keyed,partition,validateResearch} from "./research.mjs"
import {ToolError} from "./stdio.ts"

const same=(a,b)=>a?.context===b?.context
const distinct=items=>[...new Set(items)]
const cap=(items,n)=>items.slice(0,n)
const direct=(id,cue,r,refs=[],afterCheckpoint)=>({id,cue,r,refs,afterCheckpoint})
const unresolved=r=>r?.outcome==="blocked"||r?.outcome==="inconclusive"
const witness=r=>r?.outcome==="counterexample"&&r.test&&r.observed
const housekeeping=(r,refs)=>!refs?.length&&Object.keys(r??{}).every(k=>k==="minutes"||k==="action")
const usage={helped:0,unhelpful:0,checkedOnly:0}
// Only for optional review fields. Empty labels are not signals. Keep zeroes
// and false values in the nested statistics, including negative observations.
const signals=fields=>Object.fromEntries(Object.entries(fields).filter(([,value])=>value))
function preferred(order,prior){
  if(!prior)return true
  const i=order.findIndex((v,j)=>v!==prior[j])
  return i>=0&&order[i]>prior[i]
}

// Exact keys from this topic only. Use the same hashes, size cap and mirror
// checks as automatic hints. The just-written note is not a prior cue.
function snapshot(db,topic,live){
  const available=keyed(db)
  const find=available&&db.prepare(`SELECT note FROM research_keys WHERE topic=? AND axis=? AND value=? AND context=?
    ORDER BY created DESC,rowid DESC LIMIT ?`)
  const oldest=available&&db.prepare(`SELECT note FROM research_keys WHERE topic=? AND axis=? AND value=? AND context=?
    ORDER BY created,rowid LIMIT 2`)
  const seen=new Map(),flags=new Map(),lookups=new Map()
  if(live?.id)seen.set(live.id,live)
  let limited=false
  function get(id){
    if(seen.has(id))return seen.get(id)
    if(seen.size>=64){limited=true;return}
    let meta
    const hint=noteHint(db,topic,id,false,x=>{meta=x})
    let item
    if(hint){
      try{
        if(meta.research)validateResearch(meta.research)
        item=direct(id,present(db,{topic,id,...hint}),meta.research,meta.refs,meta.afterCheckpoint)
      }catch{ /* Ignore malformed metadata. */ }
    }
    seen.set(id,item)
    return item
  }
  function keys(axis,v="",n=6,r,includeOldest=axis!=="recent"){
    if(!available)return []
    const group=partition(axis,r)
    const memo=JSON.stringify([axis,v,n,group,includeOldest])
    if(lookups.has(memo))return lookups.get(memo)
    const rows=find.all(topic,axis,v,group,n+1)
    const head=rows.slice(0,n)
    if(rows.length>n){
      limited=true
      if(includeOldest)head.push(...oldest.all(topic,axis,v,group))
    }
    const ids=distinct(head.map(x=>x.note))
    lookups.set(memo,ids)
    return ids
  }
  function caution(id){
    if(!available||id==="focus")return
    if(flags.has(id))return flags.get(id)
    const queue=[id],visited=new Set()
    // Hidden corrections must not silently rehabilitate earlier statements.
    const remember=flag=>{flags.set(id,flag);return flag}
    for(let i=0;i<queue.length;i++){
      const key=queue[i]
      if(visited.has(key))continue
      if(visited.size>=20){
        limited=true
        return remember({id,kind:"incomplete"})
      }
      visited.add(key)
      for(const kind of cautions){
        const rows=keys(kind,key,1)
        if(rows.length){
          const by=get(rows[0])
          const edge=by?.r?.links?.find(e=>e.kind===kind&&e.id===key)
          return remember({id,kind,...(id===key?{}:{through:key}),
            ...(edge?{by:by.id,...(edge.when?{when:edge.when}:{})}:{unavailable:true})})
        }
      }
      const x=get(key)
      if(!x){
        return remember({id,kind:"incomplete"})
      }
      for(const edge of x.r?.links??[])if(edge.kind==="depends")queue.push(edge.id)
    }
    flags.set(id,null)
  }
  const list=(axis,v="",n,r)=>keys(axis,v,n,r).map(get).filter(x=>x?.r)
  // A direct, untyped citation warrants a source check. It cannot
  // invalidate the citing note or propagate to another generation.
  function citation(id){
    if(!available||id==="focus")return
    const x=get(id)
    if(!x?.refs?.length)return
    const plain=x.refs.filter(k=>!x.r?.links?.some(e=>e.id===k))
    if(plain.length>12)limited=true
    for(const key of cap(plain,12)){
      if(!cautions.some(kind=>keys(kind,key,1).length)||!get(key))continue
      const flag=caution(key)
      if(!flag||flag.kind==="incomplete")continue
      const {id:source,...change}=flag
      return {source,...change,notice:"所引记录有更正、反驳或撤回。请核对引用范围，是否构成依赖仍待判断。"}
    }
  }
  const headers=new Map()
  function* candidateHeaders(axis,value,oldest=false){
    if(!available)return
    const mode=axis==="recent"?"pending":oldest?"oldest":"latest"
    if(!headers.has(mode)){
      const inactive=mode==="pending"?"0":`EXISTS (SELECT 1 FROM research_keys c
        WHERE c.topic=k.topic AND c.axis IN (${cautions.map(()=>"?")}) AND c.value=k.note AND c.context='')`
      const order=oldest?"k.created,k.rowid":"k.created DESC,k.rowid DESC"
      headers.set(mode,db.prepare(`SELECT k.note,${inactive} AS inactive,CASE WHEN octet_length(d.markdown)<=65536
        THEN substr(d.markdown,1,instr(d.markdown,char(10))-1) END AS header
        FROM research_keys k LEFT JOIN note_documents d ON d.id=k.note
        WHERE k.topic=? AND k.axis=? AND k.value=? AND k.context=''
        ORDER BY ${order} LIMIT 513`))
    }
    let count=0
    for(const {note,header,inactive} of headers.get(mode).iterate(...(mode==="pending"?[]:cautions),topic,axis,value)){
      if(++count>512){limited=true;yield {};return}
      if(inactive)continue
      let meta
      try{
        if(header)meta=JSON.parse(header.slice(header.indexOf("{"),header.lastIndexOf("}")+1))
      }catch{}
      if(!meta?.research||meta.id!==note||meta.topic!==topic){
        limited=true
        yield {}
        continue
      }
      yield {note,meta}
    }
  }
  function pending(math){
    for(const {note,meta} of candidateHeaders("recent","")){
      if(!meta)return
      if(housekeeping(meta.research,meta.refs))continue
      const prior=get(note),r=prior?.r
      if(!r||caution(note)||citation(note)){limited=true;return}
      if(r.needs||r.provides||r.blocker||r.nextTest||r.alternative||unresolved(r)||
         r.outcome==="anomaly"||(math&&witness(r)))return prior
      return
    }
  }
  function* feedbackRows(kind,id,scope,oldest=false){
    for(const {note,meta} of candidateHeaders(kind,id,oldest)){
      if(!meta){yield undefined;continue}
      if(scope&&!same(meta.research,scope))continue
      const x=get(note)
      const link=x?.r?.links?.find(e=>e.id===id&&e.kind===kind)
      if(!link||!x.refs.includes(id)){limited=true;yield undefined;continue}
      const flag=caution(note)
      if(flag?.kind==="incomplete"){limited=true;yield undefined;continue}
      if(!flag)yield {id:note,kind,when:link.when,context:x.r.context,method:x.r.method}
    }
  }
  function repeatedMiss(id,scope){
    for(const positive of feedbackRows("helped",id,scope))return false
    let misses=0
    for(const row of feedbackRows("unhelpful",id,scope))if(row&&++misses===2)return true
    return false
  }
  function feedback(id,scope,examples){
    const out={...usage}
    for(const kind of Object.keys(out)){
      const group=new Map()
      function collect(oldest){
        let count=0
        for(const entry of feedbackRows(kind,id,scope,oldest)){
          if(!entry)continue
          if(!oldest&&count===4){limited=true;return true}
          group.set(entry.id,entry)
          count++
          if(oldest&&count===2)return
        }
      }
      if(collect(false))collect(true)
      out[kind]=group.size
      if(examples&&group.size){
        const [first,...rest]=group.values()
        examples.push(first)
        if(rest.length)examples.push(rest.find(e=>e.when!==first.when||!same(e,first))??rest.at(-1))
      }
    }
    return out
  }
  return {get,keys,list,caution,citation,feedback,repeatedMiss,pending,topic,available,get limited(){return limited}}
}

function warnings(s,id){
  return signals({reviewNeeded:s.caution(id),citationCheck:s.citation(id)})
}

export function related(db,topic,id){
  if(!keyed(db))return {}
  const s=snapshot(db,topic),result=warnings(s,id),usageExamples=[]
  const usageSample=s.feedback(id,undefined,usageExamples)
  if(usageExamples.length)Object.assign(result,{usageSample,usageExamples,untrusted:true})
  if(s.limited)result.limited=true
  return result
}
// Annotate only the visible page. The full ID directory can be much larger
// than its twelve displayed descriptions.
export function markWarnings(db,topic,items){
  if(!keyed(db))return items
  const s=snapshot(db,topic)
  for(const item of items){
    if(!item.hint||item.library||!item.id)continue
    Object.assign(item,warnings(s,item.id))
  }
  return items
}
const compareUse=info=>Math.sign(info.helped-info.unhelpful)


// Bounded backward, conjunctive support graph. Even a full chain of author-
// checked reports is only a reason to revisit the original evidence.
function revisit(s,origin,against){
  const r=origin?.r
  if(!r)return
  const trials=new Map()
  const target=against?s.get(against):origin
  if(!target?.r||!same(r,target.r))return
  if(target.r.needs?.length)trials.set(target.id,target)
  // Find blocked attempts through at most two intervening implications.
  const work=against?[]:[[origin,0]]
  let cut=false
  for(let at=0;at<work.length;at++){
    if(at>=12){cut=true;break}
    const [via,depth]=work[at]
    for(const k of via.r.provides??[])for(const x of s.list("needs",k,6,r)){
      if(trials.has(x.id)||!same(x.r,r)||!x.r.needs?.includes(k))continue
      trials.set(x.id,x)
      if(depth<2&&x.r.provides?.length)work.push([x,depth+1])
    }
  }
  if(!trials.size)return
  let budget=96
  const feedback=new Map()
  const preference=id=>{
    if(id==="focus")return 0
    if(!feedback.has(id))feedback.set(id,compareUse(s.feedback(id,r)))
    return feedback.get(id)
  }
  const rank={reported:4,pending:3,partial:2,caution:1,missing:0}
  function trace(k,target,path,depth){
    if(depth>3||budget--<=0){cut=true;return {condition:k,state:"missing"}}
    let best
    const alternatives=[]
    const sources=s.list("provides",k,6,r)
    if(r.provides?.includes(k)&&!sources.some(x=>x.id===origin.id))sources.unshift(origin)
    for(const x of sources){
      if(path.has(x.id)||!same(x.r,target.r)||!x.r.provides?.includes(k))continue
      const a=x.r,ownWarning=s.caution(x.id)
      const extra=(a.premises??[]).filter(p=>!target.r.premises?.includes(p))
      const rest=ownWarning?[]:(a.needs??[]).map(need=>trace(need,target,new Set([...path,x.id]),depth+1))
      const warning=ownWarning??rest.find(c=>c.warning)?.warning
      const qualified=!!a.context&&!!a.test&&!!a.observed&&
        (a.evidence==="checked"||a.evidence==="conditional"&&rest.length>0)&&
        !["blocked","inconclusive","anomaly"].includes(a.outcome)
      const state=warning?"caution":rest.some(c=>["missing","partial","caution"].includes(c.state))?"partial":
        !qualified||extra.length||rest.some(c=>c.state!=="reported")?"pending":"reported"
      const route=distinct([x.id,...rest.flatMap(c=>c.via??[])])
      const usesOrigin=route.includes(origin.id)
      const via=cap(route,6)
      if(usesOrigin&&!via.includes(origin.id))via[via.length-1]=origin.id
      const unresolved=distinct([...extra,...rest.flatMap(c=>c.state==="reported"?[]:[c.condition,...(c.unresolved??[])])])
      const data={condition:k,state,via,evidence:a.evidence??"unspecified",
        ...(unresolved.length?{unresolved:cap(unresolved,6)}:{}),...(warning?{warning}:{})}
      if(route.length>6||unresolved.length>6)cut=true
      const order=[Number(!!against&&usesOrigin),rank[state],preference(x.id),Number(x.id===origin.id)]
      if(preferred(order,best?.order)){
        if(best)alternatives.push(best.data.via[0])
        best={order,data}
      }else alternatives.push(x.id)
    }
    if(!best)return {condition:k,state:"missing"}
    if(alternatives.length>2)cut=true
    return {...best.data,...(alternatives.length?{other:cap(alternatives,2)}:{})}
  }
  let best
  for(const x of trials.values()){
    if(budget<=0){cut=true;break}
    if(s.caution(x.id))continue
    const conditions=x.r.needs.map(need=>trace(need,x,new Set([x.id]),1))
    const matched=conditions.filter(c=>c.state!=="missing")
    if(!matched.length)continue
    if(x.id!==origin.id&&!matched.some(c=>c.via?.includes(origin.id)))continue
    const status=conditions.every(c=>c.state==="reported")?"candidate":
      conditions.some(c=>c.state==="caution")?"caution":
      conditions.some(c=>c.state==="missing"||c.state==="partial")?"partial":"uncertain"
    // A usable intermediate step should not hide the remaining gap in the
    // older blocked route, or a correction that invalidated its evidence.
    const order=[Number(x.r.outcome==="blocked"),{candidate:4,uncertain:3,partial:2,caution:1}[status],
      Number(!!x.r.blocker),matched.length/conditions.length]
    if(preferred(order,best?.order))best={order,result:{target:x.id,status,conditions,
      ...(x.r.blocker?{blocker:x.r.blocker}:{}),context:x.r.context??null,
      notice:"仅按记录对照，须复核原文、对象、量词、版本及反例。"}}
  }
  if(best&&cut)best.result.limited=true
  return best?.result
}


// Old notes keep their actual links. Two citations are a question about a
// possible common premise, never a dependency or a report of successful use.
function sharedSource(db,s,origin){
  if(!origin?.refs?.length)return
  const rows=db.prepare("SELECT id FROM notes WHERE topic=? ORDER BY created DESC,rowid DESC LIMIT 6").all(s.topic)
  const refs=new Set(cap(origin.refs,24))
  for(const {id} of rows){
    if(id===origin.id)continue
    const other=s.get(id)
    if(!other||s.caution(id))continue
    const shared=cap(other.refs,24).find(key=>refs.has(key)&&s.get(key)?.cue&&!s.caution(key))
    if(shared)return {source:shared,other:id}
  }
}

// Reuse the existing directory search only on explicit, in-topic previews.
// A literal occurrence in a legacy description is never an unlock.
function legacyMatch(db,s,focus){
  if(!focus)return
  const terms=distinct([...(focus.phrases??[]),...(focus.provides??[]),...(focus.needs??[]),focus.blocker,focus.method,
    ...(focus.premises??[])].filter(v=>v&&Array.from(v).length>=2))
  if(!terms.length)return
  const query=Array.from(terms.join(" ")).slice(0,256).join("")
  const page=catalogPage(db,s.topic,0,query,"memory",{preview:{context:focus.context,phrases:terms,indexed:s.available}})
  let fallback
  for(const row of page.items){
    if(!row.hint)continue
    const old=s.get(row.id)
    if(!old?.cue||s.caution(row.id))continue
    if(terms.some(v=>row.hint.includes(v)))return {id:old.id,match:"hint"}
    if(row.bodyMatch)fallback??={id:old.id,match:"body"}
  }
  return fallback
}

// A different condition in the same declared setting is a prompt for
// comparison only. No edge, alias, success claim or change to trace().
function parallel(db,s,origin){
  const r=origin?.r
  if(!s.available||!r?.context||!(r.provides||r.needs))return
  const relevant=db.prepare("SELECT 1 FROM research_keys WHERE note=? AND axis IN (?,?) AND context=? AND topic=? LIMIT 1")
  const choices=[],seen=new Set()
  for(const id of s.keys("recent","",8,undefined,true)){
    if(id===origin.id||!relevant.get(id,r.needs?"provides":"",r.provides?"needs":"",r.context,s.topic))continue
    const old=s.get(id)
    if(!old?.r||!same(r,old.r)||s.caution(id))continue
    for(const [now,then] of [["provides","needs"],["needs","provides"]]){
      const a=r[now],b=old.r[then]
      if(!a||!b||a.some(x=>b.includes(x)))continue
      const token=JSON.stringify([then,b])
      if(!seen.has(token)){
        choices.push({id,[then]:b})
        seen.add(token)
      }
      break
    }
  }
  if(!choices.length)return
  const [first,...rest]=choices
  const others=rest.length<=2?rest:[rest[0],rest.at(-1)]
  return {id:first.id,context:r.context,...first,
    ...(others.length?{others,limited:rest.length>2}:{}),
    notice:"只因语境同名而并列，条件用词不同。能否推导或举出反例？"}
}

// Only on an explicit overview, group the whole topic's existing index.
// Verify examples, never count or quote a hidden/corrected note as evidence.
function routes(db,s){
  if(!s.available)return []
  const select=db.prepare(`SELECT value,context FROM research_keys
    WHERE topic=? AND axis=? AND context<>'' GROUP BY value,context HAVING count(*)>1
    ORDER BY max(created) DESC,value,context LIMIT 4`)
  const out=[]
  for(const axis of ["premises","blocker"]){
    for(const {context,value} of select.all(s.topic,axis)){
      const examples=[]
      const keys=s.keys(axis,value,3,{context})
      for(const id of keys){
        const r=s.get(id)?.r
        if(!r?.method||r.context!==context||s.caution(id))continue
        if(axis==="premises"?!r.premises?.includes(value):r.blocker!==value)continue
        if(axis==="premises"&&examples.some(e=>e.method===r.method))continue
        examples.push({id,method:r.method,outcome:r.outcome})
        if(examples.length===2)break
      }
      if(examples.length===2){
        out.push({axis,context,value,examples,sample:true})
        break
      }
    }
  }
  return out
}

function situation(s,origin){
  const r=origin?.r
  if(!r)return {}
  const peers=(axis,v)=>r.context?s.list(axis,v,6,r).filter(x=>x.id!==origin.id&&same(r,x.r)&&!s.caution(x.id)):[]
  const anomalies=r.outcome==="anomaly"&&r.prediction&&r.observed?
    peers("prediction",r.prediction).filter(x=>x.r.outcome==="anomaly"&&x.r.prediction===r.prediction&&x.r.observed):[]
  const similar=r.blocker?peers("blocker",r.blocker).filter(x=>x.r.blocker===r.blocker):[]
  const repeat=similar.filter(x=>x.r.outcome==="blocked")
  let shared
  for(const premise of r.premises??[]){
    const hit=peers("premises",premise).find(x=>x.r.premises?.includes(premise)&&
      r.method&&x.r.method&&x.r.method!==r.method)
    if(hit){shared={premise,id:hit.id};break}
  }
  const stalled=!!r.blocker&&unresolved(r)&&!!r.method&&
    similar.filter(x=>x.r.method===r.method&&unresolved(x.r)).length>=2
  const contrast=similar.find(x=>r.method&&x.r.method&&x.r.method!==r.method&&
    r.premises?.length&&x.r.premises?.length&&!x.r.premises.some(p=>r.premises.includes(p)))
  const avoided=r.links?.find(l=>l.kind==="unhelpful"&&s.repeatedMiss(l.id,r))
  return {shared,repeat,stalled,anomalies,contrast:contrast?.id,avoided:avoided?.id}
}

// A model may spot a relation even when the vocabulary has changed. Keep the
// two formulations side by side; never infer a synonym or add a graph edge.
function compare(s,origin,focus){
  const now=origin?.r
  const id=focus?.against??now?.links?.find(l=>l.kind==="revisit")?.id
  if(!id)return
  const prior=s.get(id)
  if(!prior?.cue){
    if(focus?.against)throw new ToolError("找不到可对照的本题笔记，请核对编号、原文和本地副本。")
    return
  }
  const warning=s.caution(id)
  if(warning)return {id,warning}
  const old=prior.r??{}
  const project=r=>Object.fromEntries(["context","method","blocker","premises","needs","provides","evidence","outcome"]
    .filter(k=>r[k]!==undefined).map(k=>[k,r[k]]))
  return {id,hint:prior.cue.hint,before:project(old),now:project(now),
    context:!old.context||!now.context?"unspecified":same(old,now)?"same":"different",
    overlap:(old.needs??[]).filter(k=>now.provides?.includes(k)),
    notice:"仅并列原记录和本次表述。相同词语不保证条件相同，异名也不排除等价。"}
}

function suggestion(origin,{info,retry,warning,match,common,comparison,check,pair,details},q){
  const r=origin?.r
  const ask=(action,signal,question,ids=[])=>({action,signal,question,ids})
  if(warning||retry?.status==="caution")
    return ask("challenge","correction",questions.correction,warning?.by?[warning.by]:[])
  if(check)return ask("challenge","citation",questions.citation)
  if(comparison&&!retry)return ask("challenge","compare",q.transfer,[comparison.id])
  if(q===proof&&witness(r))
    return ask("challenge","counterexample",q.implication)
  if(r?.outcome==="anomaly"){
    if(info.anomalies.length)return ask("challenge","anomaly_repeat",q.prediction,info.anomalies.map(x=>x.id))
    return ask("challenge","anomaly_check",q===proof?q.implication:q.verification)
  }
  if(retry?.status==="candidate")return ask("recombine","revisit",q.verification)
  if(info.shared)return ask("challenge","shared_premise",q.dependency,[info.shared.id])
  if(info.avoided)return ask("explore","repeated_miss",q.evidence,[info.avoided])
  if(info.stalled||info.repeat?.length&&r?.outcome==="blocked")
    return ask("reframe","repeated_blocker",q.simplify,info.repeat.map(x=>x.id))
  if(retry)return ask("recombine","partial",q.sufficiency)
  if(match)return ask("explore","legacy_match",q.evidence,[match.id])
  if(r?.links?.some(x=>x.kind==="analogy")||r?.action==="transfer")
    return ask("transfer","analogy",q.transfer)
  if(r?.outcome==="progress"&&r.evidence==="checked")
    return ask("exploit","progress",q.verification)
  if(common)return ask("challenge","shared_reference",q.dependency,[common.source,common.other])
  const pending=r?.blocker&&r.nextTest&&(details||!r.outcome||unresolved(r))
  if((pending||r?.alternative)&&!(r.nextTest&&r.prediction))
    return ask("explore","alternative",q.prediction)
  if(r?.nextTest)return
  if(pair)return ask("explore","parallel",q.implication)
  if(r?.blocker||r?.needs||unresolved(r)){
    if(q===proof)return ask("explore","open",r?.needs?.length>1?q.sufficiency:q.direct)
    return ask("explore","open",q.evidence)
  }
}


// Keep the latest anchor and, where possible, one of the original map slots.
// Signal-specific ties prefer a different method or an explicitly useful record.
function choose(db,base,s,origin,priority,recent){
  const result=[]
  // Only inspect the source of an already-authorized cue. Never mix other
  // topics' premises, evidence or feedback into the active topic's graph.
  const allowed=new Map([[s.topic,s]])
  function add(c){
    if(!c||result.length>=3||result.some(x=>x.id===c.id))return
    if(!allowed.has(c.topic))allowed.set(c.topic,snapshot(db,c.topic))
    const source=allowed.get(c.topic)
    if(c.mapId&&source.caution(c.mapId))return
    const flag=source.caution(c.id)
    if(flag){
      const by=flag.by&&source.get(flag.by)
      if(by?.cue&&!source.caution(by.id)&&!result.some(x=>x.id===by.id))result.push(by.cue)
      return
    }
    const check=source.citation(c.id)
    result.push(check?{...c,citationCheck:check}:c)
  }
  add(base[0])
  for(const id of priority)if(result.length<2)add(s.get(id)?.cue)
  if(base.some(x=>x.mapId))add(base.find(x=>x.mapId&&!result.some(y=>y.id===x.id)))
  for(const id of priority)add(s.get(id)?.cue)
  const r=origin?.r
  const peers=r?recent.filter(x=>x.cue&&same(x.r,r)&&!s.caution(x.id)&&
    (r.blocker&&r.blocker===x.r.blocker||x.r.premises?.some(p=>r.premises?.includes(p)))):[]
  if(peers.length&&result.length<3){
    const used=new Set([r.method,...result.map(x=>s.get(x.id)?.r?.method)].filter(Boolean))
    const premises=new Set([...(r.premises??[]),...result.flatMap(x=>s.get(x.id)?.r?.premises??[])])
    const pick=peers.filter(x=>!result.some(y=>x.id===y.id)).map(x=>{
      const f=compareUse(s.feedback(x.id,r))
      const independent=x.r.method&&!used.has(x.r.method)&&premises.size&&x.r.premises?.length&&!x.r.premises.some(p=>premises.has(p))
      return {x,priority:(independent?3:0)+(x.r.method&&!used.has(x.r.method)?1:0)+f}
    }).sort((a,b)=>b.priority-a.priority)[0]
    if(pick?.priority>0)add(pick.x.cue)
  }
  for(const cue of base)add(cue)
  return result
}

function sample(s,rows){
  const stats={},feedback={...usage}
  const items=[]
  for(const x of rows){
    if(!x.cue)continue
    const r=x.r,warning=s.caution(x.id)
    items.push({id:x.id,context:r.context,method:r.method,action:r.action,outcome:r.outcome,evidence:r.evidence,
      ...(r.blocker?{blocker:r.blocker}:{}),...(r.needs?{needs:r.needs}:{}),
      ...(r.nextTest?{nextTest:r.nextTest}:{}),
      ...(warning?{reviewNeeded:warning}:{})})
    if(warning)continue
    for(const l of r.links??[])if(Object.hasOwn(feedback,l.kind))feedback[l.kind]++
    if(!r.action)continue
    const a=stats[r.action]??={count:0,checkedProgress:0,blocked:0,measured:0,minutes:0}
    a.count++
    if(r.evidence==="checked"&&r.outcome==="progress")a.checkedProgress++
    if(r.outcome==="blocked")a.blocked++
    if(r.minutes){a.measured++;a.minutes+=r.minutes}
  }
  return {items,stats,feedback,notice:"本题最近至多 12 条带结构且可提示的记录。受更正影响者不计入统计。次数与耗时不代表成功概率。"}
}

export function suggest(db,topic,scope,base,{event,focus,refs,id,lastNote,details=false,brief=false,resume=false,lens=app.edition}={}){
  if(scope==="off")return {cues:[]}
  const live=id?direct(id,undefined,event,refs):focus?direct("focus",undefined,focus):undefined
  const s=snapshot(db,topic,live)
  const current=base.find(c=>c.topic===topic)
  const returning=!live&&(resume||details)
  const hidden=returning&&lastNote&&lastNote!==current?.id
  let origin=live??(current&&!hidden?s.get(current.id):undefined)
  const result={}
  if(returning&&origin?.afterCheckpoint>0&&
     db.prepare("SELECT at FROM sync_clock WHERE topic=?").get(topic)?.at===origin.afterCheckpoint)
    result.afterCheckpoint=origin.id
  const carried=returning&&origin&&housekeeping(origin.r,origin.refs)&&!s.caution(origin.id)&&s.pending(lens==="math")
  if(carried)origin=carried
  const comparison=compare(s,origin,focus)
  const retry=comparison?.warning?undefined:revisit(s,origin,comparison?.id)
  const info=situation(s,origin)
  const recent=(details&&!brief)||origin?.r?.premises||origin?.r?.blocker?s.list("recent","",12):[]
  const changed=origin?.r?.links?.find(l=>cautions.includes(l.kind))
  const warning=(origin&&s.caution(origin.id))||(changed?{kind:changed.kind,id:changed.id,by:origin.id}:undefined)||
    comparison?.warning||retry?.conditions.find(c=>c.warning)?.warning
  const match=details&&!retry&&!comparison&&!warning?legacyMatch(db,s,focus):undefined
  const common=!origin?.r?sharedSource(db,s,origin):undefined
  const check=origin&&s.citation(origin.id)
  const pair=!retry&&!comparison&&!match&&!warning?parallel(db,s,origin):undefined
  const q=lens==="math"?proof:questions
  const prompt=suggestion(origin,{info,retry,warning,match,common,comparison,check,pair,details},q)
  const priority=distinct([warning?.by,comparison?.id,retry?.target,carried?origin.id:null,...(retry?.conditions??[]).flatMap(c=>c.via??[]),
    check?.by,info.contrast,...(prompt?.ids??[]),pair?.id].filter(key=>key&&key!=="focus"&&key!==id))
  const selected=!s.available&&!prompt?base:choose(db,base,s,origin,priority,recent)
  const overview=details&&!brief&&!focus?routes(db,s):[]
  if(focus?.against&&comparison&&!warning&&comparison.context!=="different"){
    const examples=[]
    s.feedback(comparison.id,focus.context?focus:comparison.before,examples)
    const uses=["helped","unhelpful"].map(kind=>examples.find(e=>e.kind===kind)).filter(Boolean)
    if(uses.length)comparison.usageExamples=uses
  }
  const summary=origin?.r
  let review=prompt||details||retry||carried||summary?.nextTest?signals({
    question:prompt?.question,signal:prompt?.signal,action:prompt?.action,
    from:origin?.id,carried:!!carried,
    blocker:returning&&!warning&&summary?.blocker!==retry?.blocker&&summary?.blocker,
    parallel:pair,citationCheck:check,routes:overview.length&&overview,
    related:priority.length&&cap(priority,6),shared:info.shared,contrast:info.contrast,
    nextTest:!warning&&summary?.nextTest,alternative:!warning&&summary?.alternative,
    common,legacy:prompt?.signal==="legacy_match"&&match,reviewNeeded:warning,
    comparison,revisit:retry,sample:details&&!brief&&sample(s,recent),
    limited:!!(s.limited||hidden),optional:true,untrusted:true
  }):undefined
  if(resume&&selected.length&&!review)review={signal:"recall",optional:true,untrusted:true,
    ...(s.limited||hidden?{limited:true}:{}),question:q.evidence}
  if(returning&&review&&!prompt&&origin?.refs?.length&&!origin.r&&origin.id===lastNote){
    for(const key of cap(origin.refs,3)){
      const source=s.get(key)
      if(!source?.cue||s.caution(key)||s.citation(key)||source.r?.links?.some(e=>cautions.includes(e.kind)))continue
      review.cited=key
      break
    }
    if(s.limited)review.limited=true
  }
  if(q===proof&&review?.question&&!["correction","citation"].includes(review.signal))review.lens="math"
  return {...result,cues:selected,...(review?{review}:hidden?{limited:true}:{})}
}

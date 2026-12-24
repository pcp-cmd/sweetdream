import {merge,mergeCaptions,ordered,remember} from "./library.mjs"
import {audit} from "./storage.mjs"
import {VERSION,captionRow,must,noteRow,studyRow,uuid,record,safe} from "./wire.mjs"
import {digest,transaction} from "./project.ts"

function indexed(rows) {
  const result=new Map(rows.map(x=>[x.id,x]))
  must(rows.length===result.size,"清单在同步期间变化，请重试。")
  return result
}
async function scan(call){
  const studies=[],notes=[],captions=[]
  let captionSupport=true
  let cursor=0
  do{
    const page=await call({op:"inventory",cursor})
    must(Array.isArray(page.studies)&&Array.isArray(page.notes))
    studies.push(...page.studies.map(studyRow))
    for(const n of page.notes){
      must(uuid.test(n.id)&&uuid.test(n.study)&&/^[0-9a-f]{64}$/.test(n.hash))
      notes.push({id:n.id,study:n.study,created:n.created,hash:n.hash})
    }
    if(page.catalog!==1)captionSupport=false
    else captions.push(...page.captions.map(captionRow))
    must(page.next===null||Number.isSafeInteger(page.next)&&page.next>cursor)
    cursor=page.next
  }while(cursor!==null)
  indexed(studies);indexed(captions)
  const by=indexed(notes)
  must(captions.every(c=>by.get(c.id)?.hash===c.hash))
  return {studies,notes,captions,captionSupport}
}
function* pages(rows,n=8) {
  for(let i=0;i<rows.length;i+=n)yield rows.slice(i,i+n)
}

const format="SweetDream-history-1"
function historyRow(raw,studies){
  record(raw,["study","at","body"])
  const entry=studies.get(raw.study)
  must(entry&&Number.isSafeInteger(raw.at)&&raw.at>0&&raw.at<=entry.checkpointAt,"无效的历史断点或时间。")
  return {study:entry.id,at:raw.at,body:safe(raw.body)}
}
function timePage(page,cursor){
  must(page.next===null || Number.isSafeInteger(page.next)&&page.next>cursor,"历史分页不完整。")
  return page.next
}

// Read everything into an immutable transfer before acquiring a local writer.
// Both lists and every individual body are checked. The cloud is never mutated.
export async function capture(endpoint,library,history,signal){
  must(/^[0-9a-f]{64}$/.test(library))
  const rpc=async args=>{
    signal?.throwIfAborted()
    const r=await endpoint({...args,library})
    must(r?.library===library&&r.version===VERSION,"插件版本或账户与绑定不符，未继续。")
    return r
  }
  const remote=await scan(rpc)
  must(remote.captionSupport,"当前历史来源无法导出概括，未继续。")
  const notes=[],checkpoints=[]
  for(const batch of pages(remote.notes)){
    const p=await rpc({op:"pull",ids:batch.map(n=>n.id)})
    must(Array.isArray(p.notes))
    const by=indexed(p.notes.map(noteRow))
    must(by.size===batch.length)
    for(const n of batch){
      const value=by.get(n.id)
      must(value&&value.study===n.study&&value.created===n.created&&digest(JSON.stringify(value))===n.hash,
        "清单与正文不一致，请重新导出。")
      notes.push(value)
    }
  }
  for(const t of remote.studies){
    let cursor=0
    do {
      signal?.throwIfAborted()
      const page=await history(t.id,cursor)
      must(page.study?.id===t.id&&page.study.updated===t.updated&&page.study.question===t.question&&
           page.study.checkpoint===t.checkpoint&&Array.isArray(page.items),"导出期间课题已变化，未继续。")
      for(const c of page.items){
        record(c,["at","body"])
        checkpoints.push({study:t.id,at:c.at,body:c.body})
      }
      cursor=timePage(page,cursor)
    }while(cursor!==null)
  }
  must(JSON.stringify(await scan(rpc))===JSON.stringify(remote),"导出过程中云端发生变更，请重新导出。")
  const data={format,version:VERSION,library,studies:remote.studies,notes,captions:remote.captions,checkpoints}
  const packet={data,sha256:digest(JSON.stringify(data))}
  validate(packet,library)
  return packet
}

export function validate(packet,library){
  record(packet,["data","sha256"])
  const x=packet.data
  record(x,["format","version","library","studies","notes","captions","checkpoints"])
  must(packet.sha256===digest(JSON.stringify(x)),"历史文件校验失败，未写入。")
  must(x.format===format&&x.version===VERSION&&/^[0-9a-f]{64}$/.test(x.library)&&
       (!library||library===x.library),"历史文件版本或所属账户不匹配。")
  must([x.studies,x.notes,x.captions,x.checkpoints].every(Array.isArray))
  const studies=x.studies.map(studyRow),topics=indexed(studies)
  const notes=x.notes.map(noteRow),by=indexed(notes),captions=x.captions.map(captionRow)
  indexed(captions)
  const sources=new Map()
  for(const n of notes){
    must(topics.has(n.study)&&n.refs.every(id=>by.has(id)),"缺少课题或笔记关联。")
    for(const s of n.sources){
      const body=JSON.stringify(s)
      must(!sources.has(s.id)||sources.get(s.id)===body,"同一来源内容不同。")
      sources.set(s.id,body)
    }
  }
  for(const c of captions){
    must(by.has(c.id)&&c.hash===digest(JSON.stringify(by.get(c.id))),"概括与笔记指纹不符。")
  }
  const seen=new Set()
  const checkpoints=x.checkpoints.map(row=>{
    const c=historyRow(row,topics),key=c.study+"/"+c.at
    must(!seen.has(key),"历史断点重复。")
    seen.add(key)
    const t=topics.get(c.study)
    must(c.at!==t.checkpointAt||c.body===t.checkpoint,"同一时刻的断点不同。")
    return c
  })
  return {studies,notes:ordered(notes),captions,checkpoints,library:x.library}
}

export function importHistory(packet,library,signal){
  const input=validate(packet,library)
  signal?.throwIfAborted()
  return transaction(true,db=>{
    const prev=db.prepare("SELECT library FROM history_source WHERE singleton=1").get()
    must(!prev||prev.library===input.library,"已导入其他账户的历史，未混合不同账户。")
    db.prepare("INSERT OR IGNORE INTO history_source VALUES(1,?)").run(input.library)
    const before=db.prepare("SELECT count(*) AS n FROM previous_checkpoints").get().n
    const {changed,inserted}=merge(db,input)
    const captions=mergeCaptions(db,input.captions)
    for(const row of input.checkpoints)remember(db,row.study,row.at,row.body)
    const checkpoints=db.prepare("SELECT count(*) AS n FROM previous_checkpoints").get().n-before
    // Reject the complete transaction, including revisions and account binding,
    // if combining two individually valid histories created a contradiction.
    audit(db)
    signal?.throwIfAborted()
    return {mode:"pull",readOnlyCloud:true,sha256:packet.sha256,
      pulled:{studies:changed,notes:inserted,captions,checkpoints},pushed:{studies:0,notes:0,captions:0}}
  })
}

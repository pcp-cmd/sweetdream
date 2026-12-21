import {inventory,receive,selectNotes,receiveCaptions} from "./library.mjs"
import {VERSION,captionRow,newer,must,noteRow,studyRow,sameQuestion,uuid} from "./wire.mjs"
import {digest} from "./project.ts"

// The transport is the installed first-party connector, never model-generated text.
function indexed(rows) {
  const result=new Map(rows.map(x=>[x.id,x]))
  must(rows.length===result.size,"清单在同步期间变化，请重试。")
  return result
}
function compare(src,dst) {
  const topics=indexed(dst.studies), notes=indexed(dst.notes)
  const changes=src.studies.filter(t=>{
    const old=topics.get(t.id)
    if(!old)return true
    sameQuestion(old,t)
    return t.updated>old.updated||t.checkpointAt>old.checkpointAt
  })
  const missing=src.notes.filter(n=>{
    const old=notes.get(n.id)
    must(!old||old.hash===n.hash,"两边有同编号、不同内容的笔记，未覆盖。")
    return !old
  })
  const old=indexed(dst.captions)
  return {studies:changes,notes:missing,captions:src.captions.filter(c=>newer(c,old.get(c.id)))}
}
function summary(x){return {studies:x.studies.length,notes:x.notes.length,captions:x.captions.length}}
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
function ordered(rows,already){
  const waiting=new Map(rows.map(n=>[n.id,n]))
  const result=[]
  while(waiting.size){
    const before=waiting.size
    for(const [key,n] of waiting){
      if(n.refs.every(x=>already.has(x))){
        result.push(n)
        already.add(key)
        waiting.delete(key)
      }
    }
    must(waiting.size<before,"有断开的笔记关联，未写入。")
  }
  return result
}
function* pages(rows,n=8) {
  for(let i=0;i<rows.length;i+=n)yield rows.slice(i,i+n)
}
function* packs(rows){
  let items=[],size=0
  for(const item of rows){
    const chars=JSON.stringify(item).length
    if(items.length&&(items.length>=10||size+chars>85000)){
      yield items
      size=0;items=[]
    }
    size+=chars;items.push(item)
  }
  if(items.length)yield items
}
async function send(diff,dst,read,write) {
  const staged=[]
  for(const batch of pages(diff.notes)){
    const rows=await read(batch.map(n=>n.id))
    const by=indexed(rows.map(noteRow))
    must(by.size===batch.length)
    for(const n of batch){
      const value=by.get(n.id)
      must(value&&digest(JSON.stringify(value))===n.hash,"传输前后内容不同，请重试同步。")
      staged.push(value)
    }
  }
  const queue=ordered(staged,new Set(dst.notes.map(n=>n.id)))
  let changed=0,inserted=0
  for(const studies of packs(diff.studies))changed+=(await write({studies,notes:[]})).changed
  for(const notes of packs(queue))inserted+=(await write({studies:[],notes})).inserted
  return {studies:changed,notes:inserted}
}
export async function reconcile(endpoint,library,mode="both",signal){
  must(["check","pull","push","both"].includes(mode)&&/^[0-9a-f]{64}$/.test(library))
  const rpc=async args=>{
    signal?.throwIfAborted()
    const r=await endpoint({...args,library})
    must(r?.library===library&&r.version===VERSION,"插件版本或账户与绑定不符，未继续。")
    return r
  }
  const remote=await scan(rpc),local=inventory()
  const down=compare(remote,local),up=compare(local,remote)
  const pending={pull:summary(down),push:summary(up)}
  const done=p=>Object.values(p).every(side=>Object.values(side).every(v=>v===0))
  const noChanges=done(pending)
  const zero={studies:0,notes:0,captions:0}
  if(mode==="check"||noChanges)return {mode,aligned:noChanges,local:summary(local),cloud:summary(remote),pending,pulled:zero,pushed:zero}
  const pulled=mode==="push"?zero:await send(down,local,async ids=>(await rpc({op:"pull",ids})).notes,packet=>{
    signal?.throwIfAborted()
    return receive(packet)
  })
  const pushed=mode==="pull"?zero:await send(up,remote,selectNotes,packet=>rpc({op:"apply",data:JSON.stringify(packet)}))
  if(mode!=="push"){
    pulled.captions=0
    for(const batch of pages(down.captions,128)){
      signal?.throwIfAborted()
      pulled.captions+=receiveCaptions(batch)
    }
  }
  if(mode!=="pull"){
    pushed.captions=0
    if(remote.captionSupport)for(const batch of pages(up.captions,32)){
      pushed.captions+=(await rpc({op:"apply",data:JSON.stringify({captions:batch})})).changed
    }
  }
  const now=inventory(),end=mode==="pull"?remote:await scan(rpc)
  const left={pull:summary(compare(end,now)),push:summary(compare(now,end))}
  const aligned=done(left)
  return {mode,aligned,pulled,pushed,local:summary(now),cloud:summary(end),pending:left}
}

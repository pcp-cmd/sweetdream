import {homedir} from "node:os"
import {transaction,digest,storedDocument} from "./project.ts"
import {save} from "./notes.ts"
import {captionRow,newer,chunk,must,noteRow,sameQuestion,studyRow,uuid} from "./wire.mjs"

export function remember(db,id,at,body){
  if(body==null)return 0
  must(Number.isSafeInteger(at)&&at>0,"旧断点时间无效。")
  const old=db.prepare("SELECT body FROM previous_checkpoints WHERE topic=? AND at=?").get(id,at)
  must(!old||old.body===body,"同一时刻的旧断点不同，未覆盖。")
  return db.prepare("INSERT OR IGNORE INTO previous_checkpoints VALUES(?,?,?)").run(id,at,body).changes
}
// Use the same reference check for imported pages and local integrity audits.
export function ordered(rows){
  const children=new Map(),left=new Map(),ready=[]
  for(const row of rows){
    left.set(row.id,row.refs.length)
    if(!row.refs.length)ready.push(row)
    for(const ref of row.refs){
      if(!children.has(ref))children.set(ref,[])
      children.get(ref).push(row)
    }
  }
  for(let i=0;i<ready.length;i++){
    for(const child of children.get(ready[i].id)??[]){
      const n=left.get(child.id)-1
      left.set(child.id,n)
      if(!n)ready.push(child)
    }
  }
  must(ready.length===rows.length,"笔记关联缺失或成环，未写入。")
  return ready
}
export function markCheckpoint(db,id){
  const prev=db.prepare("SELECT checkpoint,updated,at FROM topics LEFT JOIN sync_clock ON topic=id WHERE id=?").get(id)
  const previous=Number(prev?.at||prev?.updated||0)
  remember(db,id,previous,prev?.checkpoint)
  const at=Math.max(Date.now(),previous+1)
  db.prepare("INSERT OR REPLACE INTO sync_clock VALUES(?,?)").run(id,at)
  return at
}
export function savedCheckpoints(db,topic){
  if(!db.prepare("SELECT 1 FROM sqlite_schema WHERE type='table' AND name='previous_checkpoints'").get())return []
  return db.prepare("SELECT at,body FROM previous_checkpoints WHERE topic=? ORDER BY at DESC").all(topic)
}
function asId(id){must(typeof id==="string"&&id.startsWith("m-")&&uuid.test(id.slice(2)),"含有无法同步的旧版引用，原文件保留。");return id.slice(2)}
export function documentRow(db,r){
  const raw=storedDocument(db,r.id,r.hash)
  const header="<!-- SweetDream ",sep=" -->\n\n",end=raw.indexOf(sep)
  must(raw.startsWith(header)&&end>header.length)
  const meta=JSON.parse(raw.slice(header.length,end))
  must(meta.id===r.id&&meta.topic===r.topic&&new Date(r.created).toISOString()===meta.created&&JSON.stringify(meta.refs)===r.refs)
  const sources=JSON.parse(r.sources).map(key=>db.prepare("SELECT * FROM sources WHERE id=?").get(key))
  must(sources.every(Boolean)&&JSON.stringify(sources)===JSON.stringify(meta.sources),"来源与笔记原文不一致。")
  return {meta,sources,body:raw.slice(end+sep.length)}
}
export function localNote(db,r){
  const {meta,sources,body}=documentRow(db,r)
  return noteRow({id:asId(r.id),study:r.topic,created:r.created,body,refs:meta.refs.map(asId),sources,cue:meta.cue})
}
const topicSql="SELECT id,question,checkpoint,updated,at AS checkpointAt FROM topics JOIN sync_clock ON topic=id"
function publicStudy(row){
  // The local question keeps its original paths. The transport only needs a portable label.
  const clean=s=>s?.replaceAll(homedir(),"%USERPROFILE%").replaceAll(homedir().replaceAll("\\","/"),"%USERPROFILE%")??null
  return studyRow({...row,question:clean(row.question)})
}
export function inventory(){
  return transaction(true,db=>{
    const studies=db.prepare(topicSql+" ORDER BY id").all().map(publicStudy)
    const notes=db.prepare("SELECT * FROM notes ORDER BY created,rowid").all().map(r=>{
      const n=localNote(db,r)
      return {id:n.id,study:n.study,created:n.created,hash:digest(JSON.stringify(n))}
    })
    const hashes=new Map(notes.map(n=>[n.id,n.hash]))
    const captions=db.prepare("SELECT * FROM descriptions ORDER BY id").all().map(row=>{
      const c=captionRow({...row,id:asId(row.id)})
      must(hashes.get(c.id)===c.hash,"目录与笔记版本不符，请重新核对。")
      return c
    })
    return {studies,notes,captions}
  })
}
export function selectNotes(ids){
  return transaction(false,db=>ids.map(id=>{
    const row=db.prepare("SELECT * FROM notes WHERE id=?").get("m-"+id)
    must(row)
    return localNote(db,row)
  }))
}
export function receive(packet){
  const batch=chunk(packet)
  return transaction(true,db=>merge(db,batch))
}
// Used by the one-way importer after it has validated all pages.
export function merge(db,{studies,notes}){
    let changed=0,inserted=0
    const lookup=id=>db.prepare("SELECT * FROM notes WHERE id=?").get("m-"+id)
    const known=new Set()
    for(const t of studies){
      const row=db.prepare(topicSql+" WHERE id=?").get(t.id)
      if(row){
        const old=publicStudy(row)
        sameQuestion(old,t)
        if(old.checkpointAt>t.checkpointAt)remember(db,t.id,t.checkpointAt,t.checkpoint)
        if(old.updated>=t.updated&&old.checkpointAt>=t.checkpointAt)continue
        const newer=old.checkpointAt<t.checkpointAt
        if(newer)remember(db,t.id,old.checkpointAt,old.checkpoint)
        db.prepare("UPDATE topics SET checkpoint=?,updated=max(updated,?) WHERE id=?").run(newer?t.checkpoint:old.checkpoint,t.updated,t.id)
        db.prepare("UPDATE sync_clock SET at=max(at,?) WHERE topic=?").run(t.checkpointAt,t.id)
      }else{
        db.prepare("INSERT INTO topics(id,question,checkpoint,updated,run) VALUES(?,?,?,?,NULL)").run(t.id,t.question,t.checkpoint,t.updated)
        db.prepare("INSERT INTO sync_clock VALUES(?,?)").run(t.id,t.checkpointAt)
      }
      changed++
    }
    // No files are created before commit, even for multi-page imports.
    const missing=[]
    for(const n of notes){
      const row=lookup(n.id)
      if(row)must(JSON.stringify(localNote(db,row))===JSON.stringify(n),"同一编号笔记内容不同，未覆盖。")
      else{
        must(db.prepare("SELECT 1 FROM topics WHERE id=?").get(n.study)&&n.refs.every(id=>known.has(id)||lookup(id)),"同步缺少课题或前置关联。")
        for(const s of n.sources){
          db.prepare("INSERT OR IGNORE INTO sources VALUES(?,?,?,?,?,?)").run(s.id,s.scope,s.path,s.hash,s.first,s.last)
          const persisted=db.prepare("SELECT * FROM sources WHERE id=?").get(s.id)
          must(JSON.stringify(persisted)===JSON.stringify(s),"同编号的来源记录不一致。")
        }
        missing.push(n)
      }
      known.add(n.id)
    }
    for(const n of missing){
      save(db,n.study,n.body,n.refs.map(id=>"m-"+id),n.sources.map(s=>s.id),n.cue??undefined,{id:"m-"+n.id,created:n.created})
      inserted++
    }
    return {changed,inserted}
}

export function receiveCaptions(rows){
  must(Array.isArray(rows)&&rows.length>0&&rows.length<=512&&new Set(rows.map(r=>r.id)).size===rows.length)
  return transaction(true,db=>mergeCaptions(db,rows))
}
export function mergeCaptions(db,rows){
    let changed=0
    for(const raw of rows){
      const c=captionRow(raw),key="m-"+c.id
      const note=db.prepare("SELECT * FROM notes WHERE id=?").get(key)
      must(note&&digest(JSON.stringify(localNote(db,note)))===c.hash,"找不到该版本的笔记，未写入概括。")
      const old=db.prepare("SELECT * FROM descriptions WHERE id=?").get(key)
      const update=newer(c,old)
      if(old&&old.revision!==c.revision){
        const prior=update?old:c
        const found=db.prepare("SELECT hash,summary FROM description_history WHERE id=? AND revision=?").get(key,prior.revision)
        must(!found||found.hash===prior.hash&&found.summary===prior.summary,"旧版概括有冲突，未覆盖。")
        if(!found)db.prepare("INSERT INTO description_history VALUES(?,?,?,?)").run(key,prior.hash,prior.revision,prior.summary)
      }
      if(update){
        db.prepare("INSERT INTO descriptions(id,hash,revision,summary) VALUES(?,?,?,?) ON CONFLICT(id) DO UPDATE SET revision=excluded.revision,summary=excluded.summary").run(key,c.hash,c.revision,c.summary)
        changed++
      }
    }
    return changed
}

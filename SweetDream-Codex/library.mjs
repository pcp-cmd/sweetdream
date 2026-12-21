import {readFileSync} from "node:fs"
import {homedir} from "node:os"
import {transaction,check,digest} from "./project.ts"
import {filename,save} from "./notes.ts"
import {captionRow,newer,chunk,must,noteRow,sameQuestion,studyRow,uuid} from "./wire.mjs"

function clock(db){
  db.exec("CREATE TABLE IF NOT EXISTS descriptions(id TEXT PRIMARY KEY REFERENCES notes(id),hash TEXT NOT NULL,revision INTEGER NOT NULL,summary TEXT NOT NULL);"+
    "CREATE TABLE IF NOT EXISTS sync_clock(topic TEXT PRIMARY KEY,at INTEGER NOT NULL);"+
    "CREATE TABLE IF NOT EXISTS previous_checkpoints(topic TEXT,at INTEGER,body TEXT,PRIMARY KEY(topic,at,body));"+
    "INSERT OR IGNORE INTO sync_clock SELECT id,CASE WHEN checkpoint IS NULL THEN 0 ELSE updated END FROM topics;")
}
export function markCheckpoint(db,id){
  clock(db)
  const prev=db.prepare("SELECT at FROM sync_clock WHERE topic=?").get(id)
  const at=Math.max(Date.now(),Number(prev?.at??0)+1)
  db.prepare("INSERT OR REPLACE INTO sync_clock VALUES(?,?)").run(id,at)
  return at
}
export function savedCheckpoints(db,topic){
  if(!db.prepare("SELECT 1 FROM sqlite_schema WHERE type='table' AND name='previous_checkpoints'").get())return []
  return db.prepare("SELECT at,body FROM previous_checkpoints WHERE topic=? ORDER BY at DESC").all(topic)
}
function asId(id){must(typeof id==="string"&&id.startsWith("m-")&&uuid.test(id.slice(2)),"含有无法同步的旧版引用，原文件保留。");return id.slice(2)}
function localNote(db,r){
  const path=filename(r.id)
  must(check(path),"本地记忆文件缺失，请从备份恢复。")
  const bytes=readFileSync(path)
  must(digest(bytes)===r.hash,"本地笔记已被手工修改，未上传或覆盖。")
  const raw=new TextDecoder("utf-8",{fatal:true}).decode(bytes)
  const header="<!-- SweetDream ",sep=" -->\n\n",end=raw.indexOf(sep)
  must(raw.startsWith(header)&&end>header.length)
  const meta=JSON.parse(raw.slice(header.length,end))
  must(meta.id===r.id&&meta.topic===r.topic&&new Date(r.created).toISOString()===meta.created&&JSON.stringify(meta.refs)===r.refs)
  const sources=JSON.parse(r.sources).map(key=>db.prepare("SELECT * FROM sources WHERE id=?").get(key))
  must(JSON.stringify(sources)===JSON.stringify(meta.sources))
  return noteRow({id:asId(r.id),study:r.topic,created:r.created,body:raw.slice(end+sep.length),refs:meta.refs.map(asId),sources,cue:meta.cue})
}
const topicSql="SELECT id,question,checkpoint,updated,at AS checkpointAt FROM topics JOIN sync_clock ON topic=id"
function publicStudy(row){
  // The local question keeps its original paths. The transport only needs a portable label.
  const clean=s=>s?.replaceAll(homedir(),"%USERPROFILE%").replaceAll(homedir().replaceAll("\\","/"),"%USERPROFILE%")??null
  return studyRow({...row,question:clean(row.question)})
}
export function inventory(){
  return transaction(true,db=>{
    clock(db)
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
  const {studies,notes}=chunk(packet)
  return transaction(true,db=>{
    clock(db)
    let changed=0,inserted=0
    const lookup=id=>db.prepare("SELECT * FROM notes WHERE id=?").get("m-"+id)
    const known=new Set()
    for(const t of studies){
      const row=db.prepare(topicSql+" WHERE id=?").get(t.id)
      if(row){
        const old=publicStudy(row)
        sameQuestion(old,t)
        if(old.updated>=t.updated&&old.checkpointAt>=t.checkpointAt)continue
        const newer=old.checkpointAt<t.checkpointAt
        if(newer&&old.checkpoint!=null&&old.checkpoint!==t.checkpoint)
          db.prepare("INSERT OR IGNORE INTO previous_checkpoints VALUES(?,?,?)").run(t.id,old.checkpointAt,old.checkpoint)
        db.prepare("UPDATE topics SET checkpoint=?,updated=max(updated,?) WHERE id=?").run(newer?t.checkpoint:old.checkpoint,t.updated,t.id)
        db.prepare("UPDATE sync_clock SET at=max(at,?) WHERE topic=?").run(t.checkpointAt,t.id)
      }else{
        db.prepare("INSERT INTO topics(id,question,checkpoint,updated,run) VALUES(?,?,?,?,NULL)").run(t.id,t.question,t.checkpoint,t.updated)
        db.prepare("INSERT INTO sync_clock VALUES(?,?)").run(t.id,t.checkpointAt)
      }
      changed++
    }
    // Validate the complete page before creating any files.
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
  })
}

export function receiveCaptions(rows){
  must(Array.isArray(rows)&&rows.length>0&&rows.length<=512&&new Set(rows.map(r=>r.id)).size===rows.length)
  return transaction(true,db=>{
    clock(db)
    let changed=0
    for(const raw of rows){
      const c=captionRow(raw),key="m-"+c.id
      const note=db.prepare("SELECT * FROM notes WHERE id=?").get(key)
      must(note&&digest(JSON.stringify(localNote(db,note)))===c.hash,"找不到该版本的笔记，未写入概括。")
      const old=db.prepare("SELECT * FROM descriptions WHERE id=?").get(key)
      if(newer(c,old)){
        db.prepare("INSERT INTO descriptions(id,hash,revision,summary) VALUES(?,?,?,?) ON CONFLICT(id) DO UPDATE SET revision=excluded.revision,summary=excluded.summary").run(key,c.hash,c.revision,c.summary)
        changed++
      }
    }
    return changed
  })
}

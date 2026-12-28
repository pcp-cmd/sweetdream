import { existsSync, lstatSync, mkdirSync, realpathSync, readFileSync, writeFileSync } from "node:fs"
import { createHash } from "node:crypto"
import { homedir } from "node:os"
import { isAbsolute, join, resolve } from "node:path"
import { DatabaseSync } from "node:sqlite"
import { ToolError } from "./stdio.ts"

export const project = realpathSync.native(resolve(import.meta.dirname, ".."))
const desktop = join(homedir(),"Desktop","Research-Archive")
const documents = join(homedir(),"Documents","Research-Archive-Legacy")
const configured = process.env.SWEETDREAM_GAP_DIR
const previousGap = configured || (existsSync(desktop)||!existsSync(documents)?desktop:documents)
const currentGap = configured || join(homedir(),"Desktop","Research-Library")
function present(path:string) {
  try { return !!lstatSync(path,{throwIfNoEntry:false}) }
  catch { return true }
}
export const dirs = {
  math: process.env.SWEETDREAM_MATH_DIR || join(homedir(),"Documents","Research-Notes","Vault","math"),
  gap: configured || [currentGap,desktop,documents].find(present) || currentGap
}
export const gapLocations = [
  [currentGap], [currentGap,"原始资料","历史总库"],
  ...(configured ? [] : [[desktop],[documents]])
]
export const digest = (s:string|Buffer) => createHash("sha256").update(s).digest("hex")
export const data = resolve(process.env.SWEETDREAM_DATA_DIR || join(project,".sweetdream-local"))
const canonical = (s:string) => isAbsolute(s) ? resolve(s) : s
const key = process.platform==="win32" ? project.toLowerCase() : project
function archive(math:string,gap:string) {
  const id = digest(JSON.stringify([key,"codex-project-v1",math,gap]))
  return join(data,"sweetdream-v4",id+".sqlite")
}
const archives = [...new Set((configured ? [configured] : [previousGap,desktop,documents])
  .flatMap(gap=>[archive(dirs.math,gap),archive(canonical(dirs.math),canonical(gap))]))]
export const legacy = archives.find(path=>existsSync(path)) ?? archive(canonical(dirs.math),canonical(previousGap))
export const globalLibrary = process.env.SWEETDREAM_GLOBAL === "1"
const notebook = (path:string) => digest(path).slice(0,16)
export const storage = globalLibrary ? "shared-v1" :
  archives.map(notebook).find(name=>existsSync(join(data,"notebooks",name,"state.sqlite"))) ?? notebook(legacy)
export const home = join(data,"notebooks",storage)
export const memories = join(home,"memories")
export const catalog = join(data,"catalog","current","_index.md")
export const file = join(home,"state.sqlite")

export function check(path:string, directory=false) {
  const st = lstatSync(path,{throwIfNoEntry:false})
  if (st && !(directory ? st.isDirectory() : st.isFile() && st.nlink===1))
    throw new ToolError("不支持链接或异常文件。")
  return !!st
}

export function filename(id:string,root=memories) {
  if (!/^m-[a-f0-9-]{36}$/.test(id)) throw new ToolError("笔记编号无效。")
  return join(root,id+".md")
}

export function configure(db:DatabaseSync) {
  db.exec("PRAGMA busy_timeout=60000; PRAGMA trusted_schema=OFF; PRAGMA foreign_keys=ON; PRAGMA synchronous=FULL")
}

// Keep every 0.11 key and hash. The exact UTF-8 document, including its old header,
// is now part of the same SQLite transaction as the note, links and checkpoint.
export function schema(db:DatabaseSync,root=memories) {
  const version=Number(db.prepare("PRAGMA user_version").get()!.user_version)
  if(version!==0 && version!==12)throw new ToolError("不支持此数据库版本，未写入。")
  if(version===0) db.exec(`
    CREATE TABLE IF NOT EXISTS topics(
      id TEXT PRIMARY KEY, question TEXT, checkpoint TEXT, updated INTEGER, run TEXT UNIQUE);
    CREATE TABLE IF NOT EXISTS notes(
      id TEXT PRIMARY KEY, topic TEXT REFERENCES topics(id), created INTEGER, hash TEXT, refs TEXT, sources TEXT);
    CREATE INDEX IF NOT EXISTS by_topic ON notes(topic);
    CREATE TABLE IF NOT EXISTS sources(id TEXT PRIMARY KEY, scope TEXT, path TEXT, hash TEXT, first INTEGER, last INTEGER);
    CREATE TABLE IF NOT EXISTS descriptions(id TEXT PRIMARY KEY REFERENCES notes(id),hash TEXT NOT NULL,revision INTEGER NOT NULL,summary TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS sync_clock(topic TEXT PRIMARY KEY,at INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS previous_checkpoints(topic TEXT,at INTEGER,body TEXT,PRIMARY KEY(topic,at,body));
    CREATE TABLE IF NOT EXISTS note_documents(
      id TEXT PRIMARY KEY REFERENCES notes(id), markdown TEXT NOT NULL, pending INTEGER NOT NULL CHECK(pending IN (0,1)));
    CREATE INDEX IF NOT EXISTS pending_documents ON note_documents(id) WHERE pending=1;
    CREATE TABLE IF NOT EXISTS history_source(singleton INTEGER PRIMARY KEY CHECK(singleton=1), library TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS description_history(
      id TEXT NOT NULL REFERENCES notes(id),hash TEXT NOT NULL,revision INTEGER NOT NULL,summary TEXT NOT NULL,
      PRIMARY KEY(id,revision));
    PRAGMA user_version=12;
  `)
  // A 0.11 process can finish a final save after installation. Reconcile only
  // rows without a document, never load an edited file back over a saved body.
  db.exec("INSERT OR IGNORE INTO sync_clock SELECT id,CASE WHEN checkpoint IS NULL THEN 0 ELSE updated END FROM topics;")
  // The document primary key is also a foreign key to notes. In a consistent
  // database equal cardinalities imply complete coverage. Avoid probing every
  // note on every tool call. Full audits still check all IDs, hashes and FKs.
  if(db.prepare("SELECT (SELECT count(*) FROM notes)=(SELECT count(*) FROM note_documents) AS complete").get()!.complete)return
  const missing=db.prepare("SELECT id,hash FROM notes n WHERE NOT EXISTS (SELECT 1 FROM note_documents d WHERE d.id=n.id)").all()
  for (const r of missing) {
    const path=filename(String(r.id),root)
    if (!check(path)) throw new ToolError("缺少旧笔记正文，升级已回滚。请核对原件或备份。")
    const bytes=readFileSync(path)
    const markdown=new TextDecoder("utf-8",{fatal:true,ignoreBOM:true}).decode(bytes)
    if(digest(bytes)!==r.hash || digest(markdown)!==r.hash) throw new ToolError("旧笔记指纹不符，升级已回滚，未覆盖原件。")
    db.prepare("INSERT INTO note_documents VALUES(?,?,0)").run(r.id,markdown)
  }
}

export function storedDocument(db:DatabaseSync,id:string,hash:unknown) {
  const row=db.prepare("SELECT markdown FROM note_documents WHERE id=?").get(id)
  return verifiedDocument(row?.markdown,hash)
}
export function verifiedDocument(markdown:unknown,hash:unknown) {
  if(typeof markdown!=="string" || digest(markdown)!==hash)
    throw new ToolError("本机 SQLite 正文与指纹不符，请先检查备份。")
  return markdown
}

export function checkTopicRead(db:DatabaseSync,topic:string) {
  const study=db.prepare("SELECT run FROM topics WHERE id=?").get(topic)
  if(String(study?.run).startsWith("off:"))throw new ToolError("本次已关闭历史，无法回看旧笔记。")
  return !!study
}

// A native reader must never upgrade the schema, create a library or flush pending mirrors.
export function* topicDocuments(topic:string) {
  for(const dir of [data,join(data,"notebooks"),home])
    if(!check(dir,true))throw new ToolError("本机笔记库不存在。")
  if(!check(file))throw new ToolError("本机笔记库不存在。")
  for(const suffix of ["-journal","-wal","-shm"])check(file+suffix)
  const db=new DatabaseSync(file,{readOnly:true})
  try{
    db.exec("PRAGMA busy_timeout=5000; PRAGMA trusted_schema=OFF; PRAGMA query_only=ON; BEGIN")
    if(db.prepare("PRAGMA user_version").get()?.user_version!==12)
      throw new ToolError("此版本不支持只读输出，请先核对本机库。")
    if(!checkTopicRead(db,topic))throw new ToolError("当前笔记库中没有该题号。")
    const rows=db.prepare("SELECT n.id,n.hash,d.markdown FROM notes n LEFT JOIN note_documents d ON n.id=d.id WHERE n.topic=? ORDER BY n.rowid")
    for(const row of rows.iterate(topic))yield {id:String(row.id),body:verifiedDocument(row.markdown,row.hash)}
  }finally{db.close()}
}

// Publish only committed rows. A crash before publication leaves pending=1.
// Retrying an exclusive create never overwrites a hand-edited file.
export function publishDocuments(db:DatabaseSync,root=memories) {
  const rows=db.prepare("SELECT d.id,n.hash FROM note_documents d JOIN notes n ON n.id=d.id WHERE d.pending=1").all()
  const complete=[]
  for (const row of rows) {
    try {
      const id=String(row.id), path=filename(id,root)
      const markdown=storedDocument(db,id,row.hash)
      if(!check(root,true)) throw new ToolError("本机笔记目录不可用。")
      if(!check(path)) {
        try {writeFileSync(path,markdown,{flag:"wx",mode:0o600,flush:true})}
        catch(e:any){if(e.code!=="EEXIST")throw e}
      }
      if(check(path)&&digest(readFileSync(path))===row.hash)complete.push(id)
    } catch { /* Keep this row pending. Its canonical text is already durable. */ }
  }
  // One acknowledgement transaction even when rebuilding an entire notebook.
  if(complete.length){
    db.exec("BEGIN IMMEDIATE")
    try{
      const done=db.prepare("UPDATE note_documents SET pending=0 WHERE id=? AND pending=1")
      for(const id of complete)done.run(id)
      db.exec("COMMIT")
    }catch(e){if(db.isTransaction)db.exec("ROLLBACK");throw e}
  }
  return rows.length-complete.length
}

export function transaction<T>(create:boolean, fn:(db:DatabaseSync)=>T):T|undefined {
  if (!create && !existsSync(file)) return
  for (const dir of [data,join(data,"notebooks"),home,memories]) {
    if (!check(dir,true)) {
      mkdirSync(dir,{recursive:true,mode:0o700})
      check(dir,true)
    }
  }
  for (const suffix of ["","-journal","-wal","-shm"]) check(file+suffix)
  const db = new DatabaseSync(file)
  try {
    configure(db)
    db.exec("BEGIN IMMEDIATE")
    let result:T
    try {
      schema(db)
      result=fn(db)
      db.exec("COMMIT")
    } catch(e) {
      if (db.isTransaction) db.exec("ROLLBACK")
      throw e
    }
    // Mirror I/O is never part of the outcome of the already committed save.
    let pending
    try {pending=publishDocuments(db)} catch {pending=true}
    if(pending && result && typeof result==="object" && !Array.isArray(result))
      Object.assign(result,{mirrorPending:pending,mirrorWarning:"SQLite 已提交，部分 Markdown 副本待核对。"})
    return result
  } finally { db.close() }
}

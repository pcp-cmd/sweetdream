import { existsSync, lstatSync, mkdirSync, realpathSync } from "node:fs"
import { createHash } from "node:crypto"
import { homedir } from "node:os"
import { isAbsolute, join, resolve } from "node:path"
import { DatabaseSync } from "node:sqlite"
import { ToolError } from "./stdio.ts"

export const project = realpathSync.native(resolve(import.meta.dirname, ".."))
const desktop = join(homedir(),"Desktop","SweetDream Legacy Library")
const documents = join(homedir(),"Documents","SweetDream Legacy Research Library")
const configured = process.env.SWEETDREAM_GAP_DIR
const previousGap = configured || (existsSync(desktop)||!existsSync(documents)?desktop:documents)
const currentGap = configured || join(homedir(),"Desktop","SweetDream Research Library")
function present(path:string) {
  try { return !!lstatSync(path,{throwIfNoEntry:false}) }
  catch { return true }
}
export const dirs = {
  math: process.env.SWEETDREAM_MATH_DIR || join(homedir(),"Documents","SweetDream Math Library"),
  gap: configured || [currentGap,desktop,documents].find(present) || currentGap
}
export const gapLocations = [
  [currentGap], [currentGap,"原始资料","历史总库"],
  ...(configured ? [] : [[desktop],[documents]])
]
export const digest = (s:string|Buffer) => createHash("sha256").update(s).digest("hex")
const data = resolve(process.env.SWEETDREAM_DATA_DIR || join(project,".sweetdream-local"))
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
const file = join(home,"state.sqlite")

export function check(path:string, directory=false) {
  const st = lstatSync(path,{throwIfNoEntry:false})
  if (st && !(directory ? st.isDirectory() : st.isFile() && st.nlink===1))
    throw new ToolError("不支持链接或异常文件。")
  return !!st
}

export function transaction<T>(create:boolean, fn:(db:DatabaseSync)=>T):T|undefined {
  if (!create && !existsSync(file)) return
  for (const dir of [data,join(data,"notebooks"),home,memories]) {
    if (!check(dir,true)) {
      if (!create) throw new ToolError("记忆目录缺失。")
      mkdirSync(dir,{recursive:true,mode:0o700})
      check(dir,true)
    }
  }
  for (const suffix of ["","-journal","-wal","-shm"]) check(file+suffix)
  const db = new DatabaseSync(file)
  try {
    db.exec("PRAGMA busy_timeout=3000; PRAGMA trusted_schema=OFF; BEGIN IMMEDIATE")
    if (create) db.exec(`
      CREATE TABLE IF NOT EXISTS topics(
        id TEXT PRIMARY KEY, question TEXT, checkpoint TEXT, updated INTEGER, run TEXT UNIQUE);
      CREATE TABLE IF NOT EXISTS notes(
        id TEXT PRIMARY KEY, topic TEXT REFERENCES topics(id), created INTEGER, hash TEXT, refs TEXT, sources TEXT);
      CREATE INDEX IF NOT EXISTS by_topic ON notes(topic);
      CREATE TABLE IF NOT EXISTS sources(id TEXT PRIMARY KEY, scope TEXT, path TEXT, hash TEXT, first INTEGER, last INTEGER);
    `)
    const result = fn(db)
    db.exec("COMMIT")
    return result
  } finally { db.close() }
}

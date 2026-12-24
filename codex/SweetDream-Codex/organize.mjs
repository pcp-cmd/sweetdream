// Offline data preparation only. The MCP server never imports this module.
import {closeSync, mkdirSync, openSync, readFileSync, renameSync, unlinkSync, writeFileSync} from "node:fs"
import {randomUUID} from "node:crypto"
import {spawnSync} from "node:child_process"
import {homedir} from "node:os"
import * as zlib from "node:zlib"
import {isAbsolute, join, resolve} from "node:path"
import {DatabaseSync} from "node:sqlite"
import {check, digest, project, storage} from "./project.ts"
import {clean} from "./notes.ts"

const env=process.env
function canonical(p) {
  const path=resolve(p)
  if (process.platform!=="win32") return path
  const s=path.toLowerCase()
  if (s.startsWith("\\\\?\\unc\\")) return "\\\\"+s.slice(8)
  return s.startsWith("\\\\?\\") ? s.slice(4) : s
}
function safe(text) {
  if (typeof text!=="string" || /\b(?:ticket|run)\b[\s"\\]*[:=][\s"\\]*[\da-f-]{32,}/i.test(text)) return false
  try { clean(text); return true } catch { return false }
}
function cache(roots) {
  const data=resolve(env.SWEETDREAM_DATA_DIR||join(project,".sweetdream-local"))
  const base=join(data,"organized")
  const home=join(base,storage+"-"+digest(JSON.stringify([env.CODEX_HOME||"",...roots])).slice(0,16))
  for(const dir of [data,base,home]) if(!check(dir,true)) mkdirSync(dir,{recursive:true,mode:0o700})
  for(const file of ["obelisk.sqlite","writer.lock.sqlite"]) {
    for(const suffix of ["","-journal","-shm","-wal"]) check(join(home,file+suffix))
  }
  return home
}

// Obelisk retains absent sessions on an incremental refresh. Rebuild only
// our own cache when a previously indexed session is no longer in scope.
class InventoryChanged extends Error {}

// The provider determines session structure and incremental checkpoints.
// Apply project and visibility restrictions before persisting any message bodies.
function scopedProvider(provider,readInfo,roots,sqlite) {
  const allowed=p=>typeof p==="string" && isAbsolute(p) && roots.has(canonical(p))
  // An incremental append may start with a result whose call was in the
  // previous batch. Carry only IDs of already accepted, unfinished calls.
  const pending=new Map()
  if(check(sqlite)) {
    const db=new DatabaseSync(sqlite,{readOnly:true})
    try {
      db.exec("PRAGMA trusted_schema=OFF")
      if(db.prepare("SELECT 1 FROM sqlite_schema WHERE type='table' AND name='tool_calls'").get()) {
        const open=db.prepare(`SELECT c.id,c.message_uuid FROM tool_calls c
          LEFT JOIN tool_results r ON r.tool_use_id=c.id WHERE c.name IS NOT NULL AND r.tool_use_id IS NULL`)
        for (const row of open.iterate()) pending.set(row.id,row.message_uuid)
      }
    } finally {db.close()}
  }
  return {
    ...provider,
    discover(ctx) {
      const units=provider.discover(ctx).filter(unit=>{
        if (!unit.sessionId || unit.meta?.guardian || unit.meta?.parentThreadId) return false
        const {meta,guardian}=readInfo(unit.key)
        return !guardian && allowed(meta?.cwd) && meta.id!==env.CODEX_THREAD_ID
      })
      const active=new Set(units.map(unit=>unit.sessionId))
      if(!ctx.force && ctx.indexedSessions().some(s=>!active.has(s.sessionId))) throw new InventoryChanged()
      return units
    },
    *parse(unit,cursor) {
      const stream=provider.parse(unit,cursor)
      const permitted=new Set()
      for (;;) {
        const next=stream.next()
        if(next.done) return next.value
        const row=next.value
        if(row.kind==="message") {
          const visible=allowed(row.cwd) && !row.is_meta && row.visibility==="visible" && !row.agent_id
          if(visible && row.content_type==="tool_use") permitted.add(row.uuid)
          if(!visible || row.content_type!=="text" || !safe(row.text)) row.text=null
        } else if(row.kind==="tool_call") {
          row.input_json=null
          if(!permitted.has(row.message_uuid) || /dream_/i.test(row.name) || !safe(row.name)) {
            permitted.delete(row.message_uuid)
            row.name=null
          }
        } else if(row.kind==="tool_result") {
          const previous=cursor && row.message_uuid && pending.get(row.tool_use_id)===row.message_uuid
          if((!permitted.has(row.message_uuid) && !previous) || !safe(row.content)) row.content=null
        } else if(row.kind==="session" && !safe(row.title)) row.title=null
        yield row
      }
    }
  }
}

// A complete flat export for normal file tools. No user input, search or result window.
function writeSnapshot(sqlite,jsonl) {
  check(jsonl)
  const db=new DatabaseSync(sqlite,{readOnly:true})
  const temp=jsonl+"."+randomUUID()+".tmp"
  let created=false, count=0
  try {
    db.exec("PRAGMA trusted_schema=OFF; PRAGMA query_only=ON")
    const rows=db.prepare(`
      SELECT m.session_id AS session, m.uuid AS message, m.timestamp AS time,
             m.cwd AS project, m.role, m.text, c.name AS tool, t.content AS result, t.is_error AS error
      FROM messages m
      LEFT JOIN tool_calls c ON c.session_id=m.session_id AND c.message_uuid=m.uuid
      LEFT JOIN tool_results t ON t.session_id=m.session_id AND t.tool_use_id=c.id
      WHERE m.text IS NOT NULL OR c.name IS NOT NULL
      ORDER BY m.session_id, m.timestamp, m.uuid`)
    const fd=openSync(temp,"wx",0o600)
    created=true
    try {
      for(const row of rows.iterate()) {
        writeFileSync(fd,JSON.stringify(row,(_,v)=>v===null ? undefined : v)+"\n")
        count++
      }
    } finally {closeSync(fd)}
    renameSync(temp,jsonl)
    created=false
    return count
  } finally {
    db.close()
    if(created) unlinkSync(temp)
  }
}

async function organize() {
  if(process.argv.length!==2) return {ok:false,reason:"整理命令不接受参数。"}
  if(env.SWEETDREAM_HISTORY==="off") return {ok:false,reason:"历史整理已关闭。"}
  if(typeof zlib.createZstdDecompress!=="function") {
    const runtime=join(homedir(),"AppData","Local","pi-node","current","node.exe")
    if(process.platform!=="win32" || canonical(process.execPath)===canonical(runtime) || !check(runtime))
      return {ok:false,reason:"整理历史需要支持 Zstandard 的 Node.js 22.19+。"}
    const child=spawnSync(runtime,["--experimental-strip-types","--disable-warning=ExperimentalWarning",process.argv[1]],
      {encoding:"utf8",windowsHide:true})
    return JSON.parse(child.stdout)
  }
  const extra=JSON.parse(env.SWEETDREAM_HISTORY_PROJECTS||"[]")
  if(!Array.isArray(extra) || !extra.every(p=>typeof p==="string" && isAbsolute(p)))
    return {ok:false,reason:"附加项目必须是绝对路径 JSON 数组。"}
  const roots=new Set([env.SWEETDREAM_GLOBAL==='1'?process.cwd():project,...extra].map(canonical).sort())
  const pkg=join(import.meta.dirname,"node_modules","@obelisk-apps","cli","package.json")
  if(!check(pkg) || JSON.parse(readFileSync(pkg,"utf8")).version!=="0.5.0")
    return {ok:false,reason:"未安装项目依赖 @obelisk-apps/cli 0.5.0，SD 仍可使用。"}
  // Set an isolated Obelisk home BEFORE loading the pinned core.
  const home=cache(roots)
  env.OBELISK_HOME=home
  const {buildIndex}=await import("@obelisk-apps/cli/dist/core/src/indexer.js")
  const {DB_PATH}=await import("@obelisk-apps/cli/dist/core/src/db.js")
  const {createProviderRegistry}=await import("@obelisk-apps/cli/dist/core/src/providers/registry.js")
  const {createCodexProvider}=await import("@obelisk-apps/cli/dist/core/src/providers/codex.js")
  const {readCodexRolloutInfo}=await import("@obelisk-apps/cli/dist/core/src/parsing.js")
  if(DB_PATH!==join(home,"obelisk.sqlite")) throw Error()
  const provider=scopedProvider(createCodexProvider(),readCodexRolloutInfo,roots,DB_PATH)
  const options={providerRegistry:createProviderRegistry([provider]),ignoreRecentBuild:true}
  let status
  try {status=buildIndex(options)} catch(error) {
    if(!(error instanceof InventoryChanged)) throw error
    status=buildIndex({...options,force:true})
  }
  if(!status.complete || status.skipped)
    return {ok:false,reason:"Obelisk 忙或扫描不完整，未发布新的文本快照。"}
  const jsonl=join(home,"history.jsonl")
  const records=writeSnapshot(DB_PATH,jsonl)
  return {ok:true,jsonl,sqlite:DB_PATH,records,currentSessionKnown:!!env.CODEX_THREAD_ID}
}
try {
  const status=await organize()
  console.log(JSON.stringify(status))
  if(!status.ok) process.exitCode=1
} catch {
  console.log(JSON.stringify({ok:false,reason:"整理失败，请检查范围配置、文件权限和依赖。SD 可继续研究。"}))
  process.exitCode=1
}

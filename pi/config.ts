import {isAbsolute} from "node:path"
import {check} from "./model.ts"

function configured(value:string|undefined,label:string){
  check(value && isAbsolute(value),label+" is not configured. Set an absolute directory and restart Pi.")
  return value
}
export const mathFolder=()=>configured(process.env.SWEETDREAM_MATH_DIR,"SWEETDREAM_MATH_DIR")
export const archiveFolder=()=>configured(process.env.SWEETDREAM_ARCHIVE_DIR||process.env.SWEETDREAM_GAP_DIR,"SWEETDREAM_ARCHIVE_DIR")

export function wantsArchive(question:string){
  if(/(?:\[archive\]|\u3010\u8054\u67e5\u3011)/i.test(question))return true
  const clean=(s:string)=>s.normalize("NFC").toLowerCase().trim()
  const requested=clean(question)
  return (process.env.SWEETDREAM_ARCHIVE_KEYWORDS??"")
    .split(/[,\r\n]+/).map(clean).some(k=>k.length>=2 && requested.includes(k))
}

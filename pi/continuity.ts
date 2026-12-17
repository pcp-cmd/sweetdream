const routes = [
  "Keep the smallest unproved implication and advance only one step that can be checked again.",
  "Try a different approach. Seek the smallest disconfirming control, check every original assumption, and do not call a local model a counterexample to the full claim.",
  "Try deriving a weaker but sufficient intermediate proposition from the original definitions. Identify the implication still missing.",
  "Recheck the local derivation using duality or a comparison of long exact sequences. Keep the original objects and quantifiers.",
  "Check how the same original object is held fixed across ranges. Separate conclusions for each range do not imply a uniform conclusion."
] as const
export const studyPolicy = Object.freeze({idleTurns:2, transientRetries:5, narrowRetries:1, maxReplyChars:30_000})
type Route = {routeIndex:number;idle:number}
const natural = (v:number) => Number.isSafeInteger(v) && v>=0 ? v : 0
export function nextRoute(previous:Route,result:{progress:boolean;verdict:string}):Route {
  const routeIndex=natural(previous.routeIndex)%routes.length
  if(result.verdict==="candidate") return {routeIndex:(routeIndex+1)%routes.length,idle:0}
  if(result.progress) return {routeIndex,idle:0}
  const idle=natural(previous.idle)+1
  return idle>=studyPolicy.idleTurns ? {routeIndex:(routeIndex+1)%routes.length,idle:0} : {routeIndex,idle}
}
export function routeInstruction(routeIndex:number,lastVerdict?:string):string {
  if(lastVerdict==="candidate") return "There is a candidate, not an accepted proof. Rebuild the critical step independently, seek counterexamples, and recheck all original assumptions and sources. Do not merely restate the candidate."
  return routes[natural(routeIndex)%routes.length]
}
const hardCodes=/\b(insufficient_quota|credit_balance_exhausted|organization_usage_limit_exceeded|organization_spend_limit_exceeded|project_spend_limit_exceeded|api_key_spend_limit_exceeded|billing_hard_limit_reached)\b/i
const rateCodes=/\b(rate_limit_exceeded|rate_limit_error|slow_down)\b|rate limit (?:reached|exceeded)|too many requests per (?:minute|second)|tokens per minute limit/i
export function providerFailure(value:unknown) {
  const detail=typeof value==="string"?value.slice(0,8000):""
  const match=detail.match(/^\s*(4\d\d|5\d\d)\b|(?:\bHTTP(?:\s+status)?|\bstatus(?:\s+code)?|["']status["'])\s*[:=]?\s*(4\d\d|5\d\d)\b/i)
  const status=match?.[1]||match?.[2]||detail.match(/\bAPI error \(([45]\d\d)\)/i)?.[1]
  if(hardCodes.test(detail))return {kind:"quota" as const,status}
  if(status==="429" && rateCodes.test(detail) || !status && rateCodes.test(detail)) return {kind:"transient" as const,status}
  if(status==="503" || !status && /\b(server_is_overloaded|service_unavailable_error)\b/i.test(detail))return {kind:"transient" as const,status}
  return {kind:"unclassified" as const,status}
}
export function retryDelayMs(attempt:number,random=Math.random) {
  return Math.round(Math.min(16000,1000*2**Math.max(0,Math.min(4,natural(attempt))))*(1+random()*0.25))
}


// Preserve math signs and delimiters; folding their typography can merge different claims.
export const canonicalMath=(s:string)=>s.normalize("NFC").replace(/\r\n?/g,"\n").replace(/[ \t]+$/gm,"").trim()

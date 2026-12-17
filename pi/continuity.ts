const routes = [
  "沿用最小未证箭头，只推进一个能复算的步骤。",
  "换独立角度：找最小反控，逐项检查原题全部假设，不把局部模型叫反例。",
  "换独立角度：尝试从原定义推出一个更弱但足够的中间命题，标明尚缺的蕴含。",
  "换独立角度：用对偶或比较长正合列复算已有局部推导，保留原对象和量词。",
  "换独立角度：检查同一个原对象跨区间的绑定，不能把各区间分别成立当成统一结论。"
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
  if(lastVerdict==="candidate") return "已有候选，不认定已证明。独立重建承重步骤，主动找反例，回核所有原假设和原件；不要只重述候选。"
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

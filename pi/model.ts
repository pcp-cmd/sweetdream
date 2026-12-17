import {setTimeout as sleep} from "node:timers/promises"
import {providerFailure,retryDelayMs,studyPolicy} from "./continuity.ts"
import type {ExtensionContext,ExtensionAPI} from "@earendil-works/pi-coding-agent"
export type Thinking=ReturnType<ExtensionAPI["getThinkingLevel"]>
export type StudyOutput={name:string;schema:{type:"object";properties:Record<string,object>;required:string[];additionalProperties:false}}
export function studyStreamOptions(thinking?:Thinking,shape?:StudyOutput){
  return {reasoning:thinking==="off"?undefined:thinking,...(shape?{
    onPayload:(payload:unknown,model:{api:string}) => {
      if(model.api!=="openai-responses" || !payload || typeof payload!=="object" || Array.isArray(payload))return
      const p=payload as Record<string,unknown>
      const text=p.text && typeof p.text==="object" && !Array.isArray(p.text) ? p.text : {}
      return {...p,text:{...text,format:{type:"json_schema",strict:true,name:shape.name,schema:shape.schema}}}
    }
  }:{})}
}

export class Notice extends Error {}
export class OutputLimit extends Notice {}
export function check(ok: unknown, message: string): asserts ok {
  if (!ok) throw new Notice(message)
}
function rejection(answer: {stopReason: string; errorMessage?: unknown; content: readonly {type:string}[]}) {
  if (answer.stopReason === "length") return "The model hit its output limit (length). The reply was not saved."
  if (answer.stopReason === "aborted") return "The provider reported an aborted request. The reply was not saved."
  if (answer.stopReason === "toolUse" || answer.content.some(c=>c.type==="toolCall")) return "The model returned a tool call (toolUse). This step accepts only JSON and runs no tools."
  if (answer.stopReason === "stop") return ""
  if (answer.stopReason !== "error") return "The model returned an unknown stop reason. The reply was not saved."
  const detail = typeof answer.errorMessage === "string" ? answer.errorMessage.slice(0,6000) : ""
  const {status,kind}=providerFailure(detail)
  if (kind==="quota") return "The API balance or hard quota is exhausted. The checkpoint was kept."
  if (kind==="transient") return "The provider is temporarily throttling requests or overloaded. The checkpoint was kept."
  if (status==="401" || status==="403") return "The provider denied authentication or access (HTTP "+status+"). The reply was not saved."
  if (status==="429") return "The provider returned HTTP 429 without saying whether it was a temporary rate limit or a hard quota. The checkpoint was kept."
  if (status==="404" || /model_not_found|unknown model|no such model|model.{0,90}not found/i.test(detail)) return "The model or endpoint was not found. The reply was not saved."
  if (/unsupported_(?:parameter|value)|unsupported.{0,80}(?:reasoning|parameter)|(?:reasoning|parameter).{0,80}not supported|unrecognized request argument/i.test(detail)) return "The provider did not accept the request parameters. The reply was not saved."
  if (status==="400" || status==="422") return "The provider rejected the request parameters (HTTP "+status+"). The reply was not saved."
  if (status==="408" || status==="504" || /timed?\s*out|ETIMEDOUT|deadline exceeded/i.test(detail)) return "The provider or connection timed out. The reply was not saved."
  if (/ENOTFOUND|ECONNREFUSED|ECONNRESET|fetch failed|network error/i.test(detail)) return "Could not reach the model endpoint. The reply was not saved."
  if (status && /^5/.test(status)) return "The provider returned a server error (HTTP "+status+"). The reply was not saved."
  return "The provider returned an error without a reason that can be logged safely. The reply was not saved."
}
export const modelKey=({model}:ExtensionContext)=>model && JSON.stringify([model.provider,model.id,model.baseUrl])
const shortBudget={math:{timeoutMs:90000,maxTokens:3000,maxChars:18000},project:{timeoutMs:45000,maxTokens:1400,maxChars:8192},auto:{timeoutMs:30000,maxTokens:700,maxChars:4096}}
type RequestKind=keyof typeof shortBudget | "study"
export async function request(ctx:ExtensionContext,abort:AbortSignal,systemPrompt:string,data:unknown,kind:RequestKind="project",thinking?:Thinking,shape?:StudyOutput,onRetry?:(event:{retry:number;delayMs:number})=>void){
  const key=modelKey(ctx), budget=kind==="study"?undefined:shortBudget[kind]
  check(key && ctx.model,"Select a model in Pi first.")
  // A focused study takes the cancellation signal and model output limit, not a time budget. The response size is not a cost cap.
  const signal=budget?AbortSignal.any([abort,AbortSignal.timeout(budget.timeoutMs)]):abort
  signal.throwIfAborted()
  let onAbort:()=>void
  const stopped=new Promise<never>((_,reject)=>{onAbort=()=>reject(new Notice("The request was canceled or timed out. Nothing was saved."));signal.addEventListener("abort",onAbort,{once:true})})
  const input={systemPrompt,messages:[{role:"user" as const,content:[{type:"text" as const,text:JSON.stringify(data)}],timestamp:Date.now()}]}
  const hasModelCap=Number.isSafeInteger(ctx.model.maxTokens) && ctx.model.maxTokens>0
  const opts={signal,maxRetries:0,cacheRetention:"none" as const,...(budget?{timeoutMs:budget.timeoutMs,maxTokens:budget.maxTokens}:
    hasModelCap?{maxTokens:ctx.model.maxTokens}:{})}
  // Keep SDK retries off: only explicitly retryable provider responses may be
  // retried here. An ambiguous network error may have already been processed.
  const deliver=()=>kind==="study"
    ? ctx.modelRegistry.streamSimple(ctx.model,input,{...opts,...studyStreamOptions(thinking,shape)}).result()
    : ctx.modelRegistry.complete(ctx.model,input,opts)
  const run=async()=>{
    let answer=await deliver()
    for(let retry=0;kind==="study"&&answer.stopReason==="error"&&providerFailure(answer.errorMessage).kind==="transient"&&retry<studyPolicy.transientRetries;retry++){
      const delayMs=retryDelayMs(retry)
      await sleep(delayMs,undefined,{signal})
      signal.throwIfAborted()
      check(modelKey(ctx)===key,"The model changed. The checkpoint was kept; no retry was sent.")
      onRetry?.({retry:retry+1,delayMs})
      answer=await deliver()
    }
    return answer
  }
  const answer=await Promise.race([stopped,run()]).finally(()=>signal.removeEventListener("abort",onAbort))
  check(!signal.aborted && modelKey(ctx)===key,"The model changed. The stale result was discarded.")
  const failure = rejection(answer)
  if(!failure) {
    // The raw reply is handled only by the JSON validator below.
  } else if(answer.stopReason==="length") {
    const count=(n:unknown)=>typeof n==="number" && Number.isSafeInteger(n) && n>=0 ? String(n) : "unknown"
    const visible=answer.content.reduce((n,c)=>n+(c.type==="text" ? c.text.length : 0),0)
    throw new OutputLimit(failure+" Output tokens: "+count(answer.usage?.output)+"; reasoning tokens: "+count(answer.usage?.reasoning)+"; visible characters: "+visible+"; advertised model limit: "+count(ctx.model.maxTokens)+". Actual capacity also depends on context.")
  } else throw new Notice(failure)
  const raw=answer.content.map(c=>c.type==="text"?c.text:"").join("").trim()
  check(raw.length<=(budget?.maxChars??studyPolicy.maxReplyChars),"The reply exceeded the size limit and was not saved.")
  try {return JSON.parse(kind==="math" || kind==="study"?raw.replace(/^```(?:json)?\s*([\s\S]+?)\s*```$/i,"$1"):raw)}
  catch {throw new Notice("The model did not return valid JSON. The reply was not saved.")}
}

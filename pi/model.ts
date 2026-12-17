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
  if (answer.stopReason === "length") return "模型输出达到上限（length）；未保存。"
  if (answer.stopReason === "aborted") return "模型接口报告请求中止（aborted）；未保存。"
  if (answer.stopReason === "toolUse" || answer.content.some(c=>c.type==="toolCall")) return "模型返回工具调用（toolUse）；此步骤只接受 JSON，不执行工具。"
  if (answer.stopReason === "stop") return ""
  if (answer.stopReason !== "error") return "模型返回了未知的结束状态；未保存。"
  const detail = typeof answer.errorMessage === "string" ? answer.errorMessage.slice(0,6000) : ""
  const {status,kind}=providerFailure(detail)
  if (kind==="quota") return "API 余额或硬额度已耗尽；已保留断点。"
  if (kind==="transient") return "模型服务暂时限流或过载；已保留断点。"
  if (status==="401" || status==="403") return "模型接口拒绝认证或访问（HTTP "+status+"）；未保存。"
  if (status==="429") return "模型接口返回 HTTP 429，但未指明是短时限流还是硬额度；已保留断点。"
  if (status==="404" || /model_not_found|unknown model|no such model|model.{0,90}not found/i.test(detail)) return "模型或接口未找到（error）；未保存。"
  if (/unsupported_(?:parameter|value)|unsupported.{0,80}(?:reasoning|parameter)|(?:reasoning|parameter).{0,80}not supported|unrecognized request argument/i.test(detail)) return "模型接口不接受本次请求的参数（error）；未保存。"
  if (status==="400" || status==="422") return "模型接口拒绝了请求参数（HTTP "+status+"）；未保存。"
  if (status==="408" || status==="504" || /timed?\s*out|ETIMEDOUT|deadline exceeded/i.test(detail)) return "模型接口或连接超时（error）；未保存。"
  if (/ENOTFOUND|ECONNREFUSED|ECONNRESET|fetch failed|network error/i.test(detail)) return "连接模型接口失败（error）；未保存。"
  if (status && /^5/.test(status)) return "模型服务端报错（HTTP "+status+"）；未保存。"
  return "模型接口返回错误（error），未提供可安全记录的原因；未保存。"
}
export const modelKey=({model}:ExtensionContext)=>model && JSON.stringify([model.provider,model.id,model.baseUrl])
const shortBudget={math:{timeoutMs:90000,maxTokens:3000,maxChars:18000},project:{timeoutMs:45000,maxTokens:1400,maxChars:8192},auto:{timeoutMs:30000,maxTokens:700,maxChars:4096}}
type RequestKind=keyof typeof shortBudget | "study"
export async function request(ctx:ExtensionContext,abort:AbortSignal,systemPrompt:string,data:unknown,kind:RequestKind="project",thinking?:Thinking,shape?:StudyOutput,onRetry?:(event:{retry:number;delayMs:number})=>void){
  const key=modelKey(ctx), budget=kind==="study"?undefined:shortBudget[kind]
  check(key && ctx.model,"请先选择 Pi 模型。")
  // 定题只继承取消信号和模型输出上限；回包字符数不是费用上限。
  const signal=budget?AbortSignal.any([abort,AbortSignal.timeout(budget.timeoutMs)]):abort
  signal.throwIfAborted()
  let onAbort:()=>void
  const stopped=new Promise<never>((_,reject)=>{onAbort=()=>reject(new Notice("已取消或超时，未保存。"));signal.addEventListener("abort",onAbort,{once:true})})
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
      check(modelKey(ctx)===key,"模型已变更；已保留断点，不重试。")
      onRetry?.({retry:retry+1,delayMs})
      answer=await deliver()
    }
    return answer
  }
  const answer=await Promise.race([stopped,run()]).finally(()=>signal.removeEventListener("abort",onAbort))
  check(!signal.aborted && modelKey(ctx)===key,"模型已变更，已丢弃过期结果。")
  const failure = rejection(answer)
  if(!failure) {
    // The raw reply is handled only by the JSON validator below.
  } else if(answer.stopReason==="length") {
    const count=(n:unknown)=>typeof n==="number" && Number.isSafeInteger(n) && n>=0 ? String(n) : "未知"
    const visible=answer.content.reduce((n,c)=>n+(c.type==="text" ? c.text.length : 0),0)
    throw new OutputLimit(failure+" 输出词元 "+count(answer.usage?.output)+"，其中推理 "+count(answer.usage?.reasoning)+"；可见正文 "+visible+" 字符；模型标称上限 "+count(ctx.model.maxTokens)+"。序列实际可用量也受上下文影响。")
  } else throw new Notice(failure)
  const raw=answer.content.map(c=>c.type==="text"?c.text:"").join("").trim()
  check(raw.length<=(budget?.maxChars??studyPolicy.maxReplyChars),"回复过长，未保存。")
  try {return JSON.parse(kind==="math" || kind==="study"?raw.replace(/^```(?:json)?\s*([\s\S]+?)\s*```$/i,"$1"):raw)}
  catch {throw new Notice("模型没有返回有效 JSON，未保存。")}
}

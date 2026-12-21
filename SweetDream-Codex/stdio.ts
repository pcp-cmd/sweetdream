import { createInterface } from "node:readline"
import app from "./package.json" with {type:"json"}

type Fields = Record<string, unknown>
type Id = string | number
export type Tool = { name: string, description: string, inputSchema: Fields }
export class ToolError extends Error {}

const versions = ["2025-11-25", "2025-06-18", "2025-03-26", "2024-11-05"]
const object = (v: unknown): v is Fields => !!v && typeof v === "object" && !Array.isArray(v)
const validId = (v: unknown): v is Id => typeof v === "string" || Number.isSafeInteger(v)

function accepts(rule: unknown, value: unknown): boolean {
  if (!object(rule)) return false
  if (Array.isArray(rule.enum) && !rule.enum.includes(value)) return false
  switch (rule.type) {
    case "string": {
      if (typeof value !== "string") return false
      const min = Number(rule.minLength ?? 0), max = Number(rule.maxLength ?? Infinity)
      if (value.length >= min && value.length <= max && min <= 1) return true
      if (value.length < min || value.length > 2 * max) return false
      const length = Array.from(value).length
      return length >= min && length <= max
    }
    case "array":
      return Array.isArray(value) && value.length >= Number(rule.minItems ?? 0) &&
        value.length <= Number(rule.maxItems ?? Infinity) && value.every(item => accepts(rule.items, item))
    case "integer": return Number.isSafeInteger(value) && Number(value)>=Number(rule.minimum??0)
    case "boolean": return typeof value === "boolean"
    default: return false
  }
}

export function invalid(schema: Fields, args: unknown) {
  if (!object(args)) return "工具参数必须为对象。"
  const fields = schema.properties ?? {}
  if (schema.type !== "object" || !object(fields)) return "工具参数定义错误。"
  if (Array.isArray(schema.required)) {
    const missing = schema.required.find(key => !Object.hasOwn(args, key))
    if (missing) return "请提供必填参数 " + missing
  }
  for (const [key, value] of Object.entries(args)) {
    if (!Object.hasOwn(fields, key)) return "含有未声明的参数。"
    if (!accepts(fields[key], value)) return "请核对参数 " + key + " 的类型、范围和允许值。"
  }
}

export function message(error: unknown) {
  if (error instanceof ToolError) return error.message
  if (error instanceof Error && error.constructor === Error && !("code" in error) &&
      /^(?:[\p{Script=Han}，。！？、：；（）“”]| [en] ){1,200}$/u.test(error.message)) return error.message
  return "工具执行失败。请检查本地资料、记忆库和授权状态。"
}

function output(id: Id | null, body: Fields) {
  process.stdout.write(JSON.stringify({ jsonrpc: "2.0", id, ...body }) + "\n")
}
const fail = (id: Id | null, code: number, message: string) => output(id, { error: { code, message } })
function result(id: Id, data: unknown, isError = false) {
  const text = JSON.stringify(data ?? null)
  output(id, { result: { content: [{ type: "text", text }], isError } })
}

export function serve(tools: Tool[], call: (name: string, args: Fields, signal: AbortSignal) => Promise<unknown>,
                      close: () => void): void {
  const pending = new Map<Id, AbortController>()
  let phase: "new" | "starting" | "ready" | "closed" = "new"

  async function receive(line: string) {
    let req: unknown
    try { req = JSON.parse(line) }
    catch { return fail(null, -32700, "Parse error") }
    if (!object(req) || req.jsonrpc !== "2.0" || typeof req.method !== "string")
      return fail(null, -32600, "Invalid Request")
    const { id, method, params = {} } = req
    if (id === undefined) {
      if (method === "notifications/initialized" && phase === "starting") phase = "ready"
      if (method === "notifications/cancelled" && object(params) && validId(params.requestId))
        pending.get(params.requestId)?.abort()
      return
    }
    if (!validId(id) || pending.has(id)) return fail(null, -32600, "Invalid request id")
    if (!object(params)) return fail(id, -32602, "Invalid params")
    if (method === "ping") return output(id, { result: {} })
    if (method === "initialize") {
      if (phase !== "new") return fail(id, -32600, "Already initialized")
      const version = params.protocolVersion
      if (typeof version !== "string") return fail(id, -32602, "Missing protocolVersion")
      phase = "starting"
      return output(id, { result: {
        protocolVersion: versions.includes(version) ? version : versions[0],
        capabilities: { tools: {} },
        serverInfo: { name: "sweetdream", version: app.version }
      } })
    }
    if (phase !== "ready") return fail(id, -32002, "Server not initialized")
    if (method === "tools/list") return output(id, { result: { tools } })
    if (method !== "tools/call") return fail(id, -32601, "Method not found")
    const { name, arguments: args = {} } = params
    const tool = tools.find(t => t.name === name)
    if (!tool || !object(args)) return fail(id, -32602, "Unknown tool or invalid arguments")
    const problem = invalid(tool.inputSchema, args)
    if (problem) return result(id, { error: problem }, true)
    const controller = new AbortController()
    pending.set(id, controller)
    try {
      const data = await call(tool.name, args, controller.signal)
      if (!controller.signal.aborted) result(id, data)
    } catch (error) {
      if (!controller.signal.aborted) result(id, { error: message(error) }, true)
    } finally { pending.delete(id) }
  }

  const input = createInterface({ input: process.stdin, terminal: false, crlfDelay: Infinity })
  input.on("line", line => { if (line.trim()) void receive(line) })
  process.stdout.on("error", () => input.close())
  input.once("close", () => {
    phase = "closed"
    for (const controller of pending.values()) controller.abort()
    close()
  })
}

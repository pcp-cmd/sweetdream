// Also loaded when a process started before the upgrade first audits new records.
type Fields = Record<string, unknown>
export const object = (v: unknown): v is Fields => !!v && typeof v === "object" && !Array.isArray(v)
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
    case "object": return object(value) && !invalid(rule,value) && Object.keys(value).length>=Number(rule.minProperties??0)
    case "integer": return Number.isSafeInteger(value) && Number(value)>=Number(rule.minimum??0) && Number(value)<=Number(rule.maximum??Infinity)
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


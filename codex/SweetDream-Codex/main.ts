import { readFileSync } from "node:fs"
import { serve, message } from "./stdio.ts"

const action=process.argv[2]
if (action==="--notes") {
  const {pipeline}=await import("node:stream/promises")
  const {topicLines}=await import("./notes.ts")
  try {
    await pipeline(topicLines(process.argv.slice(3)),process.stdout)
  } catch (error) {
    // An early match may close the downstream search program's input.
    if((error as NodeJS.ErrnoException)?.code!=="EPIPE"){
      console.error("原文输出未完成，请勿据此判断缺失。"+message(error))
      process.exitCode=1
    }
  }
} else {
  const { execute, tools } = await import("./tools.ts")
  if (!action) serve(tools,execute,()=>{})
  else if (action==="--tools") console.log(JSON.stringify(tools))
  else {
    try {
      const args = JSON.parse(readFileSync(0,"utf8").replace(/^\uFEFF/,""))
      console.log(JSON.stringify(await execute(action,args,new AbortController().signal)))
    } catch (error) {
      console.log(JSON.stringify({error:message(error)}))
      process.exitCode=1
    }
  }
}

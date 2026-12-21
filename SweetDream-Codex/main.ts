import { readFileSync } from "node:fs"
import { serve, message } from "./stdio.ts"
import { execute, tools } from "./tools.ts"

const action=process.argv[2]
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

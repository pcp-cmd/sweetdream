import {mcp} from "./dream.mjs"

export function createWorker({authenticate}={}){
  return {
    fetch(request,env){
      const path=new URL(request.url).pathname.replace(/\/$/,"")
      if(path==="/mcp")return mcp(request,env,{authenticate})
      if(path==="")return new Response("SweetDream — a durable research notebook. Connect through your approved private plugin.",{
        headers:{"Content-Type":"text/plain; charset=utf-8","Cache-Control":"no-store"}
      })
      return new Response("Not found",{status:404})
    }
  }
}
export default createWorker()

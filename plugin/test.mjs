import assert from "node:assert/strict"
import {existsSync,mkdtempSync,readFileSync,rmSync} from "node:fs"
import {join} from "node:path"
import {tmpdir} from "node:os"
import {test} from "node:test"
import {configure} from "./configure-plugin.mjs"

test("configure only a fresh disposable package from explicit values; no embedded deployment",t=>{
  const temp=mkdtempSync(join(tmpdir(),"sd-plugin-fixture-"));t.after(()=>rmSync(temp,{recursive:true,force:true}))
  const out=join(temp,"candidate"),cfg={name:"sweetdream-fixture",id:"asdk_app_sites_fixture",website:"https://private-site.example.invalid"}
  for(const v of [{name:""},{id:"none"},{website:"http://example.invalid"},{website:"https://example.invalid/?key=fake"}]){assert.throws(()=>configure(out,{...cfg,...v}));assert(!existsSync(out))}
  configure(out,cfg)
  const read=f=>JSON.parse(readFileSync(join(out,f),"utf8"))
  assert.deepEqual(Object.keys(read(".app.json").apps),[cfg.name])
  assert.equal(read(".app.json").apps[cfg.name].id,cfg.id)
  for(const [file,field] of [["plugin.json",v=>v.extensions["com.openai"].interface.websiteURL],[".codex-plugin/plugin.json",v=>v.interface.websiteURL]]){
    const v=read(file)
    assert.equal(v.version,"1.0.1")
    assert.equal(v.name,cfg.name)
    assert.equal(field(v),cfg.website+"/")
  }
  assert.throws(()=>configure(out,cfg),/已存在/)
  const skill=readFileSync(join(out,"skills","sweetdream","SKILL.md"),"utf8")
  assert.match(skill,/不开题/)
  assert.match(skill,/不承诺关闭对话后仍在运行/)
  assert.match(skill,/不盲目重发/)
  assert.match(skill,/每页都传 cursorVersion:1/)
  assert.match(skill,/next 原样传给 pageToken/)
  assert.match(skill,/整数 next 沿用 cursor/)
  assert.match(skill,/按需传 includeLinks:true/)
})

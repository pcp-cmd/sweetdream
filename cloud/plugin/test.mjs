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
  assert.throws(()=>configure(out,cfg),/already exists/)
  const skill=readFileSync(join(out,"skills","sweetdream","SKILL.md"),"utf8")
  assert.match(skill,/^description: Use when the user explicitly asks SweetDream to explore/m)
  assert.match(skill,/An ordinary research question does not start SweetDream/)
  assert.match(skill,/do not start a study/i)
  assert.match(skill,/Do not schedule work without separate authorization or promise to keep running after the conversation is closed/)
  assert.match(skill,/do not retry blindly/i)
  assert.match(skill,/cursorVersion: 1\` on every page/)
  assert.match(skill,/next\` unchanged as \`pageToken/)
  assert.match(skill,/integer \`next\` as \`cursor/)
  assert.match(skill,/includeLinks: true/)
})

import assert from "node:assert/strict"
import {mkdirSync,mkdtempSync,rmSync,writeFileSync} from "node:fs"
import {join} from "node:path"
import {tmpdir} from "node:os"
import {test} from "node:test"
import {installationPlan} from "../install.mjs"

test("recognizes declared package identity, canonical installs, legacy paths and misses unrelated names",()=>{
  const root=mkdtempSync(join(tmpdir(),"sweetdream-install-fixture-"))
  try{
    const agentDir=join(root,"agent"),cwd=join(root,"project"),pi=join(cwd,".pi"),candidate=join(root,"candidate")
    for(const dir of [agentDir,pi,candidate])mkdirSync(dir,{recursive:true})
    const manifest=(path,name)=>writeFileSync(join(path,"package.json"),JSON.stringify({name,pi:{extensions:["./sweetdream.ts"]}}))
    const settings=(packages,dir=agentDir)=>writeFileSync(join(dir,"settings.json"),JSON.stringify({packages}))
    const plan=()=>installationPlan(candidate,{agentDir,cwd})
    manifest(candidate,"sweetdream-pi")
    assert.equal(plan().state,"ready")
    settings(["../candidate"])
    assert.equal(plan().state,"registered")
    for(const id of ["3.1","3.2","3.2.0","3.2.1"]){
      const old=join(root,"SweetDream-Pi-"+id)
      mkdirSync(old);manifest(old,"sweetdream-pi")
      settings([{source:old}])
      assert.equal(plan().state,"conflict",id)
    }
    const renamed=join(root,"renamed")
    mkdirSync(renamed);manifest(renamed,"sweetdream-pi")
    settings([renamed])
    assert.equal(plan().state,"conflict")
    manifest(renamed,"unrelated")
    settings(["../candidate",renamed])
    assert.equal(plan().state,"registered")
    settings(["../../candidate"],pi)
    assert.equal(plan().state,"conflict")
    settings([],pi)
    settings(["npm:sweetdream-pi@3.2.0"])
    assert.equal(plan().state,"conflict")
    settings(["../SweetDream-Pi-2.1"])
    assert.equal(plan().state,"conflict")
    settings([])
    assert.equal(plan().state,"ready")
  }finally{rmSync(root,{recursive:true,force:true})}
})

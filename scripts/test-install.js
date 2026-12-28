import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import assert from 'node:assert/strict'
import {spawnSync} from 'node:child_process'
const base=fs.mkdtempSync(path.join(os.tmpdir(),'芯探 setup '))
const env={...process.env,NPUSCOUT_INSTALL_DIR:path.join(base,'app'),INSIGHT_HOME:path.join(base,'data'),CODEX_HOME:base,APPDATA:base,USERPROFILE:base,HOME:base,INSIGHT_PYTHON:JSON.parse(spawnSync(process.execPath,["bin/npuscout.js","doctor"],{encoding:"utf8",env:{...process.env,INSIGHT_HOME:path.join(base,"data")}}).stdout).python.exe,INSIGHT_INPUT_ROOTS:''}
function setup(args,expected=0){
  const r=spawnSync(process.execPath,['install.js',...args],{env,encoding:'utf8',windowsHide:true})
  assert.equal(r.status,expected,r.stderr)
  return JSON.parse(expected?r.stderr:r.stdout)
}
try{
  const run=setup(['--verify'])
  assert(run.local_mcp && run.check.ok && fs.existsSync(run.demo.html))
  for(const [file,old,args] of [
    ['config.toml','[mcp_servers.other]\ncommand="other"\n',['--codex']],
    ['client.json','{"mcpServers":{"other":{"command":"other"}}}',['--json-config',path.join(base,'client.json')]]
  ]){
    const target=path.join(base,file)
    fs.writeFileSync(target,old)
    const first=setup(args)
    assert.equal(first.client,'written')
    assert.equal(fs.readFileSync(first.backup,'utf8'),old)
    assert.equal(setup(args).client,'unchanged')
    const conflict=fs.readFileSync(target,'utf8').replaceAll('npuscout.js','conflict.js')
    assert(conflict.includes('other'))
    fs.writeFileSync(target,conflict)
    assert.match(setup(args,1).error,/未覆盖/)
    assert.equal(fs.readFileSync(target,'utf8'),conflict)
  }
  const trae=path.join(base,'Trae CN','User','mcp.json')
  fs.mkdirSync(path.dirname(trae),{recursive:true})
  const legacy={insight:{command:'old',args:['old.js']}}
  fs.writeFileSync(trae,'\uFEFF'+JSON.stringify({mcpServers:legacy}))
  assert.equal(setup(['--trae','--verify']).legacy,'preserved')
  assert.equal(setup(['--trae']).client,'unchanged')
  assert.deepEqual(JSON.parse(fs.readFileSync(trae,'utf8').slice(1)).mcpServers.insight,legacy.insight)
  fs.mkdirSync(path.join(base,'.workbuddy'))
  const wb=setup(['--workbuddy'])
  assert.equal(wb.client,'written')
  assert.equal(wb.client_verified,false)
  assert.match(wb.next,/信任/)
  assert.equal(setup(['--workbuddy']).client,'unchanged')
  console.log('PASS Trae, WorkBuddy, legacy, BOM, combined verify')
  console.log('PASS demo, MCP, TOML, JSON, backup, repeat, conflict')
} finally {fs.rmSync(base,{recursive:true,force:true})}

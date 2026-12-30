// All client paths, data and installations live under this test's temporary directory.
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import assert from 'node:assert/strict'
import {spawnSync} from 'node:child_process'
import {DatabaseSync} from 'node:sqlite'
import {managed} from '../core/setup.js'
import {root,python} from '../core/local.js'

const tmp=fs.mkdtempSync(path.join(os.tmpdir(),'芯探 update '))
const old=path.join(tmp,'old'), data=path.join(tmp,'data'), file=path.join(tmp,'config.toml')
const env={...process.env,NPUSCOUT_INSTALL_DIR:path.join(tmp,'app'),INSIGHT_HOME:data,
  INSIGHT_INPUT_ROOTS:'',INSIGHT_PYTHON:python().exe,CODEX_HOME:tmp,APPDATA:tmp,
  DSH_HOME:path.join(tmp,'dsh'),USERPROFILE:tmp,HOME:tmp}
const read=f=>fs.readFileSync(f,'utf8')
function run(script,args=[],fail=false){
  const r=spawnSync(process.execPath,[path.resolve(root,script),...args],{env,cwd:tmp,encoding:'utf8',windowsHide:true})
  assert.equal(r.status,fail?1:0,r.stderr||r.stdout)
  return JSON.parse(fail?r.stderr:r.stdout)
}
try{
  for(const f of managed(root)){
    const dest=path.join(old,f)
    fs.mkdirSync(path.dirname(dest),{recursive:true})
    fs.copyFileSync(path.join(root,f),dest)
  }
  const manifest=path.join(old,'package.json')
  fs.writeFileSync(manifest,JSON.stringify({...JSON.parse(read(manifest)),version:'1.0.0'}))
  const initial='\uFEFF# keep\n[mcp_servers.other]\ncommand="other"\n'
  fs.writeFileSync(file,initial)
  const install=path.join(old,'install.js')
  run(install,['--codex'])
  const prior='\uFEFF'+read(file).replace(/^\uFEFF/,'')+'enabled_for_test = "preserve"\n'
  fs.writeFileSync(file,prior)
  fs.mkdirSync(path.join(data,'cases'),{recursive:true})
  fs.writeFileSync(path.join(data,'cases','sample'),'case')
  const db=new DatabaseSync(path.join(data,'insight.db'))
  db.exec("PRAGMA journal_mode=WAL; CREATE TABLE sample(n); INSERT INTO sample VALUES(42)")
  const args=['--upgrade','--codex','--verify']
  assert.equal(run('install.js',[...args,'--check']).update_available,true)
  assert.equal(read(file),prior)
  assert.match(run('update.js',['--github','https://github.com/example/NPUScout'],true).error,/仅支持/)
  assert.match(run('install.js',['--codex'],true).error,/未覆盖/)
  if(process.argv.includes('--online')){
    const remote=run('update.js',['--github','https://github.com/hu669293657/NPUScout','--codex'])
    assert.equal(remote.status,'updated')
    assert.equal(run('update.js',['--rollback','--codex']).status,'rolled_back')
    assert.equal(read(file),prior)
    console.log('PASS GitHub',remote.commit)
  }
  const bad=path.join(tmp,'broken')
  fs.cpSync(old,bad,{recursive:true})
  fs.writeFileSync(path.join(bad,'package.json'),JSON.stringify({...JSON.parse(read(manifest)),version:'1.0.1'}))
  fs.writeFileSync(path.join(bad,'scripts','demo.js'),'process.exit(1)')
  assert.match(run(path.join(bad,'install.js'),args,true).error,/自检失败/)
  assert.equal(read(file),prior)
  const upgraded=run('install.js',args)
  assert.equal(upgraded.status,'updated')
  assert.equal(read(upgraded.backup),prior)
  assert(read(file).startsWith(initial)&&read(file).includes('preserve'))
  assert.equal(read(path.join(upgraded.data_backup,'cases','sample')),'case')
  const copy=new DatabaseSync(path.join(upgraded.data_backup,'insight.db'),{readOnly:true})
  assert.equal(copy.prepare('select n from sample').get().n,42)
  copy.close()
  db.close()
  assert.equal(run('install.js',args).status,'unchanged')
  fs.appendFileSync(file,'\n[other]\nvalue = 3\n')
  assert.equal(run('update.js',['--rollback']).status,'rolled_back')
  assert.equal(read(file),prior+'\n[other]\nvalue = 3\n')
  console.log('PASS Codex, SQLite WAL, case files, idempotence, rollback, other settings')
  const json=path.join(tmp,'client.json')
  const trae=path.join(tmp,'Trae CN','User','mcp.json')
  const wb=path.join(tmp,'.workbuddy','mcp.json')
  for(const [target,client] of [[json,['--json-config',json]],[trae,['--trae']],[wb,['--workbuddy']]]){
    fs.mkdirSync(path.dirname(target),{recursive:true})
    fs.writeFileSync(target,'{"mcpServers":{"insight":{"command":"other"}}}')
    run(install,client)
    assert.equal(run('install.js',['--upgrade',...client]).status,'updated')
    assert.equal(JSON.parse(read(target)).mcpServers.insight.command,'other')
    assert.equal(run('update.js',['--rollback',...client]).status,'rolled_back')
    fs.writeFileSync(target,read(target).replace('npuscout.js','foreign.js'))
    assert.match(run('install.js',['--upgrade',...client],true).error,/未知启动入口/)
  }
  console.log('PASS Trae, WorkBuddy, JSON, foreign entry rejection')
  const modules=path.resolve(process.env.DSH_HOME||path.join(os.homedir(),'.dsh'),'profiles','node_modules')
  if(fs.existsSync(path.join(modules,'yaml'))){
    const profiles=path.join(env.DSH_HOME,'profiles')
    const patch=path.join(profiles,'desktop','cordis.patch.yml')
    fs.mkdirSync(path.dirname(patch),{recursive:true})
    fs.symlinkSync(modules,path.join(profiles,'node_modules'),'junction')
    fs.writeFileSync(patch,'# preserve\n- id: other\n')
    const dsh=['--dsh','desktop']
    run(install,dsh)
    const before=read(patch)
    assert.equal(run('install.js',['--upgrade',...dsh]).status,'updated')
    assert.equal(run('update.js',['--rollback',...dsh]).status,'rolled_back')
    assert.equal(read(patch),before)
    console.log('PASS DSH desktop')
  }
}finally{
  try{fs.rmSync(tmp,{recursive:true,force:true,maxRetries:3})}catch{console.warn('Test files retained:',tmp)}
}

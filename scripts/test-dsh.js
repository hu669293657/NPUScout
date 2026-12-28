// Optional integration check with the local DSH MCP plugin, without model calls.
import {spawnSync} from 'node:child_process'
import {createRequire} from 'node:module'
import {pathToFileURL} from 'node:url'
import fs from 'node:fs'
import path from 'node:path'
import os from 'node:os'
import assert from 'node:assert/strict'
import {addDshPatch} from '../core/dsh-install.js'

const profiles=path.resolve(process.env.DSH_HOME||path.join(os.homedir(),'.dsh'),'profiles')
const modules=path.join(profiles,'node_modules')
const yaml=createRequire(import.meta.url)(path.join(modules,'yaml'))
const {apply}=await import(pathToFileURL(path.join(modules,'@deepseek-ai/dsh-mcp-client/lib/index.js')))
const tmp=fs.mkdtempSync(path.join(os.tmpdir(),'npuscout-dsh-'))
const tools=new Map(),cleanup=[]
const ctx={root:{},logger:console,on(){},get(){},inject(){},
  effect(fn){cleanup.push(fn())},
  tools:{register(def){tools.set(def.name,def);return ()=>tools.delete(def.name)}}}
try{
  const app=path.join(tmp,'app')
  const r=spawnSync(process.execPath,['install.js','--verify'],{cwd:path.resolve(import.meta.dirname,'..'),encoding:'utf8',
    env:{...process.env,NPUSCOUT_INSTALL_DIR:app,INSIGHT_HOME:path.join(tmp,'data')}})
  assert.equal(r.status,0,r.stderr)
  const setup=JSON.parse(r.stdout)
  const patch=fs.readFileSync(path.join(setup.config_dir,'dsh.patch.yml'),'utf8')
  const file=path.join(profiles,'desktop','cordis.patch.yml')
  const sample='# existing settings\n- id: other\n  config: {}\n'
  const merged=addDshPatch(file,sample,patch,false)
  assert(merged.startsWith(sample))
  assert.equal(addDshPatch(file,merged,patch,false),null)
  assert.throws(()=>addDshPatch(file,'- id: mcp-npuscout',patch,false))
  assert.throws(()=>addDshPatch(file,'invalid: [',patch,false))
  const cfg=yaml.parse(patch)[0].insert[0].config
  cfg.env.INSIGHT_HOME=path.join(app,'demo-data')
  await apply(ctx,{...cfg,failOnStartupError:true,reconnect:false})
  assert.equal(tools.size,7)
  async function call(name,args={}){
    const t=tools.get('mcp__npuscout__insight_'+name)
    const reply=await t.execute(args,{signal:AbortSignal.timeout(20000)})
    return JSON.parse(reply.content[0].text)
  }
  assert.equal((await call('skills')).skills.length,7)
  const entry=(await call('list')).cases[0]
  const state=await call('status',{case_id:entry.id})
  assert.equal(state.evidence[0].id,'E001')
  assert.equal(state.evidence[0].source.location,'2')
  console.log('PASS DSH profile merge, 7 tools, 7 skills, demo case and E001')
}finally{
  for(const fn of cleanup.reverse())await fn?.()
  fs.rmSync(tmp,{recursive:true,force:true})
}

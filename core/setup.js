import fs from 'node:fs'
import path from 'node:path'
import os from 'node:os'
import {spawnSync} from 'node:child_process'
import {createHash} from 'node:crypto'
import {check as ensure} from './local.js'

export const base = process.env.NPUSCOUT_INSTALL_DIR || path.join(process.env.LOCALAPPDATA || path.join(os.homedir(),'.local','share'),'NPUScout','app')
if (process.platform==='win32' && parseInt(process.versions.node)<24) {
  const candidates=[process.env.NPUSCOUT_NODE,...[process.env.ProgramW6432,process.env.ProgramFiles].filter(Boolean).map(d=>path.join(d,'nodejs','node.exe'))]
  for(const exe of new Set(candidates)){
    if(!exe || !path.isAbsolute(exe) || !fs.existsSync(exe))continue
    const v=spawnSync(exe,['-p','process.versions.node'],{encoding:'utf8',windowsHide:true,timeout:5000})
    if(v.status===0 && parseInt(v.stdout)>=24){
      const r=spawnSync(exe,process.argv.slice(1),{stdio:'inherit',windowsHide:true})
      process.exit(r.status??1)
    }
  }
}
export function managed(dir){
  return fs.readdirSync(dir,{recursive:true,withFileTypes:true}).map(e=>{
    const file=path.join(e.parentPath,e.name)
    ensure(!e.isSymbolicLink(),'安装包不支持符号链接')
    return e.isFile()?path.relative(dir,file).split(path.sep).join('/'):''
  }).filter(f=>f&&!/^(integration\/local\/|\.git\/|node_modules\/)|(^|\/)(__pycache__|\.venv|\.pytest_cache)\/|\.pyc$|(^|\/)\.env|\.db(-.*)?$/.test(f)).sort()
}
export function digest(dir,files){
  const hash=createHash('sha256')
  for(const f of files)hash.update(JSON.stringify([f,createHash('sha256').update(fs.readFileSync(path.join(dir,f))).digest('hex')]))
  return hash.digest('hex')
}

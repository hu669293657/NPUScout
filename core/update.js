import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import {spawnSync} from 'node:child_process'
import {randomUUID} from 'node:crypto'
import {parseArgs} from 'node:util'
import {base,digest,managed} from './setup.js'
import {check} from './local.js'
import {client} from './update-client.js'

const repo='https://github.com/hu669293657/NPUScout'
const read=file=>fs.readFileSync(file,'utf8')
const save=(file,data)=>fs.writeFileSync(file,data,{flag:'wx',mode:0o600})
const entry=dir=>path.join(dir,'bin','npuscout.js')
const flags=['codex','trae','workbuddy','dsh','json-config']
function options(args,local){
  const boolean={type:'boolean'},string={type:'string'}
  const {values:v}=parseArgs({args,options:{
    codex:boolean,trae:boolean,workbuddy:boolean,dsh:string,'json-config':string,
    check:boolean,verify:boolean,rollback:boolean,github:string,help:boolean
  }})
  const selected=flags.filter(k=>k in v)
  check(selected.length<=1&&selected.every(k=>v[k]),'一次只能指定一个客户端，参数不能为空')
  check(!(v.rollback&&(local||v.check||'github' in v))&&!(local&&'github' in v),'更新来源或回滚参数冲突')
  if('github' in v)check(/^https:\/\/github\.com\/hu669293657\/NPUScout(?:\.git)?\/?$/i.test(v.github),'仅支持 '+repo)
  if(!selected.length)v.codex=true
  return v
}
function version(dir){
  const pkg=JSON.parse(read(path.join(dir,'package.json')))
  check(pkg.name==='npuscout'&&/^\d+\.\d+\.\d+$/.test(pkg.version)&&fs.existsSync(entry(dir)),'无效 NPUScout 包')
  return pkg.version
}
function installed(dir){
  check(path.dirname(dir)===path.resolve(base)&&fs.lstatSync(dir).isDirectory(),'非本安装器管理的目录，请核对 NPUSCOUT_INSTALL_DIR')
  const v=version(dir)
  check(path.basename(dir)===v+'-'+digest(dir,managed(dir)).slice(0,12),'安装目录校验失败，未覆盖')
  return v
}
function git(cwd,args){
  const r=spawnSync('git',['-c','http.followRedirects=false',...args],{
    cwd,encoding:'utf8',timeout:120000,windowsHide:true,env:{...process.env,GIT_TERMINAL_PROMPT:'0'}})
  check(r.status===0,'无法读取官方仓库，请检查 Git、网络及仓库访问权限')
  return r.stdout.trim()
}
async function snapshot(home,folder){
  const dbFile=path.join(home,'insight.db'),cases=path.join(home,'cases')
  if(fs.existsSync(dbFile)){
    check(fs.lstatSync(dbFile).isFile(),'案例库路径异常')
    const {DatabaseSync,backup}=await import('node:sqlite')
    const db=new DatabaseSync(dbFile,{readOnly:true})
    try{await backup(db,path.join(folder,'insight.db'))}finally{db.close()}
  }
  if(fs.existsSync(cases))fs.cpSync(cases,path.join(folder,'cases'),{recursive:true,filter:f=>{
    check(!fs.lstatSync(f).isSymbolicLink(),'案例目录含链接，请手动备份')
    return true
  }})
}
function replace(c,expected,text){
  const tmp=c.file+'.'+randomUUID()
  save(tmp,text)
  try{
    check(read(c.file)===expected,'配置已被其他进程修改，请重试')
    fs.renameSync(tmp,c.file)
  }finally{if(fs.existsSync(tmp))fs.unlinkSync(tmp)}
}
function verify(source,c,result){
  const env={...process.env,INSIGHT_HOME:c.cfg.env.INSIGHT_HOME,
    INSIGHT_INPUT_ROOTS:c.cfg.env.INSIGHT_INPUT_ROOTS??process.env.INSIGHT_INPUT_ROOTS??''}
  if(c.cfg.env.INSIGHT_PYTHON)env.INSIGHT_PYTHON=c.cfg.env.INSIGHT_PYTHON
  const r=spawnSync(process.execPath,[path.join(source,'install.js'),'--verify'],{
    cwd:source,env,timeout:180000,encoding:'utf8',windowsHide:true})
  check(r.status===0,'安装或自检失败，原配置未切换。请检查 Node、Python、输入白名单和演示环境')
  const info=JSON.parse(r.stdout)
  check(info.check?.ok&&info.local_mcp&&info.skills?.length===7&&info.demo?.html,'新版自检未通过')
  check(installed(info.install_dir)===result.target_version,'安装版本不匹配')
  Object.assign(result,{local_mcp:true,demo:info.demo,install_dir:info.install_dir})
  return info.install_dir
}
async function perform(v,source,result,temp){
  const c=client(v)
  const current=path.dirname(path.dirname(c.cfg.args[0]))
  check(c.cfg.args[0]===entry(current),'未知启动入口，未覆盖')
  result.client_config=c.file
  result.current_version=installed(current)
  const history=c.file+'.npuscout-backups'
  if(v.rollback){
    const marker=path.join(history,path.basename(current)+'.json')
    check(fs.existsSync(marker),'当前安装没有可用的回滚记录')
    const record=JSON.parse(read(marker))
    check(record.to===current&&record.client===c.file,'回滚记录不匹配')
    source=record.from
    installed(source)
  }else if(!source){
    git(temp,['clone','--quiet','--depth','1',repo+'.git','source'])
    source=path.join(temp,'source')
    result.commit=git(source,['rev-parse','HEAD'])
  }
  const files=managed(source)
  result.target_version=version(source)
  const diff=result.target_version.localeCompare(result.current_version,'en',{numeric:true})
  const same=diff===0&&digest(source,files)===digest(current,managed(current))
  result.update_available=diff>0||(diff===0&&!same)
  if(v.check||same||(!v.rollback&&diff<0)){
    result.status=v.check?'checked':same?'unchanged':'local_newer'
    return
  }
  check(!fs.existsSync(history)||fs.lstatSync(history).isDirectory(),'备份目录异常')
  fs.mkdirSync(history,{recursive:true,mode:0o700})
  const folder=fs.mkdtempSync(path.join(history,'snapshot-'))
  result.backup=path.join(folder,path.basename(c.file))
  save(result.backup,c.old)
  result.data_backup=path.join(folder,'data')
  fs.mkdirSync(result.data_backup,{mode:0o700})
  await snapshot(c.cfg.env.INSIGHT_HOME,result.data_backup)
  const target=verify(source,c,result)
  if(v.rollback)check(target===source,'回滚目标校验失败')
  const text=c.render(entry(target))
  const marker=path.join(history,path.basename(target)+'.json')
  const pending=marker+'.'+randomUUID()
  save(pending,JSON.stringify({from:current,to:target,client:c.file,backup:result.backup}))
  replace(c,c.old,text)
  try{
    check(read(c.file)===text&&client(v).cfg.args[0]===entry(target),'切换校验失败')
    fs.renameSync(pending,marker)
  }catch(e){
    replace(c,text,c.old)
    throw Error('已恢复原配置。'+e.message)
  }
  result.status=v.rollback?'rolled_back':'updated'
  result.client_verified=false
  result.next='刷新客户端或重开会话，调用 npuscout 的 insight_skills 并核对 7 项。'
}
export async function update(args,local){
  const result={}
  let temp
  try{
    const v=options(args,local)
    if(v.help){
      console.log('node update.js [--check | --rollback | --github '+repo+'] [--codex | --trae | --workbuddy | --dsh PROFILE | --json-config ABS_PATH]\nnode install.js --upgrade [--codex] [--verify]\n默认客户端 Codex。升级及回滚自动执行自检。')
      return
    }
    check(path.isAbsolute(base),'NPUSCOUT_INSTALL_DIR 需要绝对路径')
    check(parseInt(process.versions.node)>=24,'需要 Node.js 24+')
    if(!local&&!v.rollback)temp=fs.mkdtempSync(path.join(os.tmpdir(),'npuscout-update-'))
    await perform(v,local,result,temp)
    console.log(JSON.stringify(result,null,2))
  }catch(e){
    console.error(JSON.stringify({...result,error:e.message},null,2))
    process.exitCode=1
  }finally{
    if(temp){
      try{fs.rmSync(temp,{recursive:true,force:true,maxRetries:3})}
      catch{console.warn('未能清理更新临时目录',temp)}
    }
  }
}

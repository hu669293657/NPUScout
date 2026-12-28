import {profileFor,addDshPatch} from './core/dsh-install.js'
// Local, non-interactive installer. Never registers a client unless explicitly selected.
import fs from 'node:fs'
import path from 'node:path'
import os from 'node:os'
import { spawnSync } from 'node:child_process'
import { createHash, randomUUID } from 'node:crypto'
import { isDeepStrictEqual } from 'node:util'

const root = path.dirname(process.argv[1])
const version = JSON.parse(fs.readFileSync(path.join(root,'package.json'))).version
const base = process.env.NPUSCOUT_INSTALL_DIR || path.join(process.env.LOCALAPPDATA || path.join(os.homedir(),'.local','share'),'NPUScout','app')
const raw = process.argv.slice(2)
const verify = raw.includes('--verify')
const args = raw.filter(a=>a!=='--verify')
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
const result = {version, client:'pending', local_mcp:false}
const read = file => fs.readFileSync(file,'utf8')
const parse = file => JSON.parse(read(file))
function ensure(ok,msg){ if(!ok) throw Error(msg) }
function run(file,argv,options={}){
  const proc = spawnSync(file,argv,{encoding:'utf8',timeout:60000,windowsHide:true,...options})
  ensure(proc.status===0,proc.error?.message || proc.stderr?.trim() || proc.stdout || '子进程失败')
  return proc.stdout
}
function managed(dir){
  return fs.readdirSync(dir,{recursive:true,withFileTypes:true}).map(e=>{
    const file=path.join(e.parentPath,e.name)
    ensure(!e.isSymbolicLink(),'安装包不支持符号链接')
    return e.isFile()?path.relative(dir,file).split(path.sep).join('/'):''
  }).filter(f=>f&&!/^(integration\/local\/|\.git\/|node_modules\/)|(^|\/)(__pycache__|\.venv|\.pytest_cache)\/|\.pyc$|(^|\/)\.env|\.db(-.*)?$/.test(f)).sort()
}
function digest(dir,files){
  const hash=createHash('sha256')
  for(const f of files)hash.update(JSON.stringify([f,createHash('sha256').update(fs.readFileSync(path.join(dir,f))).digest('hex')]))
  return hash.digest('hex')
}
function deploy(){
  const files=managed(root)
  const hash=digest(root,files)
  const dest=path.resolve(base,version+'-'+hash.slice(0,12))
  ensure(!dest.startsWith(root+path.sep),'安装目录不能位于解压目录内')
  if(!fs.existsSync(dest)){
    fs.mkdirSync(path.dirname(dest),{recursive:true})
    const staging=fs.mkdtempSync(dest+'.tmp-')
    for(const f of files){
      const target=path.join(staging,f)
      fs.mkdirSync(path.dirname(target),{recursive:true})
      fs.copyFileSync(path.join(root,f),target)
    }
    ensure(digest(staging,files)===hash,'复制校验失败')
    fs.renameSync(staging,dest)
  }
  ensure(digest(dest,managed(dest))===hash,'目标目录已修改，未覆盖。请指定其他 NPUSCOUT_INSTALL_DIR')
  return dest
}
function register(file,format,cfg,configDir){
  ensure(path.isAbsolute(file),'请提供绝对配置路径')
  result.client_config=file
  const exists=fs.existsSync(file)
  if(exists)ensure(fs.lstatSync(file).isFile(),'配置不是普通文件，停止自动合并')
  const old=exists?read(file):''
  const clean=old.replace(/^\uFEFF/,'')
  let next
  if(format==='dsh'){
    next=addDshPatch(file,clean,read(path.join(configDir,'dsh.patch.yml')))
    if(next===null)return 'unchanged'
  }else if(format==='codex'){
    const toml=s=>JSON.parse(run(cfg.env.INSIGHT_PYTHON,['-I','-B','-X','utf8','-c',
      'import sys,json,tomllib; print(json.dumps(tomllib.loads(sys.stdin.read()).get("mcp_servers",{})))'],{input:s}))
    const servers=toml(clean)
    if(isDeepStrictEqual(servers.npuscout,cfg))return 'unchanged'
    ensure(!Object.hasOwn(servers,'npuscout'),'已存在不同的 npuscout 配置，未覆盖。请核对后手动切换版本')
    if(Object.hasOwn(servers,'insight'))result.legacy='preserved'
    next=clean+'\n'+read(path.join(configDir,'codex.toml'))
    ensure(isDeepStrictEqual(toml(next).npuscout,cfg),'TOML 校验失败')
  }else{
    let doc
    try{doc=JSON.parse(exists?clean:'{}')}catch{throw Error('需要标准 JSON，带注释的配置请手动合并')}
    const obj=x=>x&&typeof x==='object'&&!Array.isArray(x)
    ensure(obj(doc)&&(!Object.hasOwn(doc,'mcpServers')||obj(doc.mcpServers)),'配置格式不支持')
    const servers=doc.mcpServers??={}
    if(isDeepStrictEqual(servers.npuscout,cfg))return 'unchanged'
    ensure(!Object.hasOwn(servers,'npuscout'),'已存在不同的 npuscout 配置，未覆盖。请核对后手动切换版本')
    if(Object.hasOwn(servers,'insight'))result.legacy='preserved'
    servers.npuscout=cfg
    next=JSON.stringify(doc,null,2)+'\n'
  }
  fs.mkdirSync(path.dirname(file),{recursive:true})
  if (old.startsWith('\uFEFF') && format!=='codex') next='\uFEFF'+next
  const tmp=file+'.'+randomUUID()
  fs.writeFileSync(tmp,next,{mode:0o600,flag:'wx'})
  if(exists){
    ensure(read(file)===old,'配置已变化，请重试')
    result.backup=file+'.bak-'+randomUUID()
    fs.writeFileSync(result.backup,old,{mode:0o600,flag:'wx'})
    fs.renameSync(tmp,file)
  }else{fs.linkSync(tmp,file);fs.unlinkSync(tmp)}
  return 'written'
}
try{
  ensure(Number(process.versions.node.split('.')[0])>=24,'需要 Node.js 24+')
  ensure(!args.length||(args.length===1&&['--codex','--trae','--workbuddy'].includes(args[0]))||(args.length===2&&['--json-config','--dsh'].includes(args[0])),'用法 node install.js [--codex | --trae | --workbuddy | --dsh PROFILE | --json-config ABS_PATH] [--verify]')
  const dest=result.install_dir=deploy()
  const cli=op=>JSON.parse(run(process.execPath,[path.join(dest,'bin','npuscout.js'),op]))
  result.check=cli('doctor')
  const dir=result.config_dir=cli('config').config_dir
  const cfg=parse(path.join(dir,'trae-workbuddy.json')).mcpServers.npuscout
  const requests=[['initialize',{protocolVersion:'2025-06-18',capabilities:{},clientInfo:{name:'setup',version}}],['notifications/initialized',{}],['tools/list',{}],['tools/call',{name:'insight_skills',arguments:{}}]]
  const input=requests.map(([method,params],i)=>JSON.stringify({jsonrpc:'2.0',method,params,id:i===1?undefined:i})).join('\n')+'\n'
  const out=run(cfg.command,cfg.args,{env:{...process.env,...cfg.env},input}).trim().split('\n').map(s=>JSON.parse(s))
  result.tools=out[1].result.tools.map(t=>t.name)
  result.skills=JSON.parse(out[2].result.content[0].text).skills.map(s=>s.name)
  ensure(result.tools.length===7&&result.skills.length===7,'MCP 自检失败')
  result.local_mcp=true
  if(verify){
    const demo=JSON.parse(run(process.execPath,[path.join(dest,'scripts','demo.js')],{env:{...process.env,INSIGHT_HOME:path.join(path.dirname(dest),'demo-data')}}))
    ensure(demo.evidence[0].id==='E001'&&Object.values(demo.report_files).every(f=>read(f).includes('E001')),'演示报告校验失败')
    result.demo=demo.report_files
  }
  if(args[0]==='--dsh')result.client=register(profileFor(args[1]),'dsh',cfg,dir)
  if(args[0]==='--trae'){
    const file=path.join(process.env.APPDATA||'','Trae CN','User','mcp.json')
    ensure(path.isAbsolute(file)&&fs.existsSync(file),'未识别 Trae CN 配置，请通过 MCP 设置添加或指定 --json-config')
    result.client=register(file,'json',{type:'stdio',...cfg},dir)
  }
  if(args[0]==='--workbuddy'){
    const folder=path.join(os.homedir(),'.workbuddy')
    ensure(fs.existsSync(folder),'未找到 WorkBuddy 用户目录，请先启动客户端或手动合并')
    result.client=register(path.join(folder,'mcp.json'),'json',cfg,dir)
  }
  if(args[0]==='--codex')result.client=register(path.join(process.env.CODEX_HOME||path.join(os.homedir(),'.codex'),'config.toml'),'codex',cfg,dir)
  if(args[0]==='--json-config')result.client=register(args[1],'json',cfg,dir)
  result.client_verified=false
  result.next='请在客户端刷新或新开会话，实际调用 npuscout 服务的 insight_skills 并确认 7 项。'
  if(args[0]==='--workbuddy'){
    result.next='在 WorkBuddy 打开专家·技能·连接器 → 连接器 → 自定义连接器。若列表为空，点添加 MCP，确认编辑器已有 npuscout，在 JSON 末尾加一个空格，保存并返回列表。首次连接需用户本人核对服务后点击信任。'+result.next
  }
  if(args[0]==='--dsh')result.next='重载所选 DSH profile 后核对 mcp__npuscout__insight_skills。不要用旧插件的 insight_skills 代替。'
  if(result.client==='pending')result.next='尚未注册客户端。请使用 --codex、--trae、--workbuddy 或手动合并生成的配置。'+result.next
  console.log(JSON.stringify(result,null,2))
}catch(e){
  const msg=e.message.includes('tomllib')?'自动合并需要 Python 3.11+ 和有效 TOML，请手动合并 codex.toml':e.message
  console.error(JSON.stringify({...result,error:msg},null,2));process.exitCode=1
}

import fs from 'node:fs'
import path from 'node:path'
import os from 'node:os'
import {createRequire} from 'node:module'
import {spawnSync} from 'node:child_process'
import {isDeepStrictEqual} from 'node:util'
import {check,python} from './local.js'
import {profileFor} from './dsh-install.js'

function codex(text){
  const exe=python()?.exe
  check(exe,'Codex 需要 Python 3.11+')
  const code='import sys,json,tomllib; print(json.dumps(tomllib.loads(sys.stdin.read()),default=str))'
  const r=spawnSync(exe,['-I','-B','-X','utf8','-c',code],{input:text,encoding:'utf8',windowsHide:true,timeout:10000})
  check(r.status===0,'请检查 TOML 和 Python 3.11+')
  const doc=JSON.parse(r.stdout)
  return {doc,cfg:doc.mcp_servers?.npuscout}
}

function dsh(file){
  const modules=path.resolve(path.dirname(file),'../node_modules')
  const yaml=createRequire(import.meta.url)(path.join(modules,'yaml'))
  const shared=path.resolve(modules,'../../cordis.patch.yml')
  check(!fs.existsSync(shared)||!/npuscout/i.test(fs.readFileSync(shared,'utf8')),'DSH 全局配置冲突')
  const manifest=path.join(path.dirname(file),'package.json')
  if(fs.existsSync(manifest)){
    const deps=JSON.parse(fs.readFileSync(manifest)).dependencies||{}
    check(!Object.keys(deps).some(k=>/npuscout/i.test(k)),'DSH 接入包需手动迁移')
  }
  return text=>{
    const parsed=yaml.parseDocument(text,{logLevel:'silent'})
    check(!parsed.errors.length&&!parsed.warnings.length,'请检查 DSH YAML')
    const doc=parsed.toJS({maxAliasCount:0})
    const items=doc.flatMap(row=>[row,...(Array.isArray(row?.insert)?row.insert:[])])
      .filter(it=>it?.id==='mcp-npuscout'||it?.config?.serverName==='npuscout')
    const item=items[0]
    check(items.length===1&&item.id==='mcp-npuscout'&&item.name==='@deepseek-ai/dsh-mcp-client'&&
      item.config?.serverName==='npuscout'&&item.config.transport==='stdio','未找到唯一的标准 DSH 接入')
    return {doc,cfg:item.config}
  }
}

export function client(options){
  const home=os.homedir()
  let file,parse=text=>{
    const doc=JSON.parse(text)
    return {doc,cfg:doc.mcpServers?.npuscout}
  }
  if(options.dsh){
    file=profileFor(options.dsh)
    parse=dsh(file)
  }else if(options.trae)file=path.join(process.env.APPDATA||'','Trae CN','User','mcp.json')
  else if(options.workbuddy)file=path.join(home,'.workbuddy','mcp.json')
  else if(options['json-config'])file=options['json-config']
  else{
    file=path.join(process.env.CODEX_HOME||path.join(home,'.codex'),'config.toml')
    parse=codex
  }
  check(path.isAbsolute(file)&&fs.existsSync(file)&&fs.lstatSync(file).isFile(),'请检查客户端配置路径，首次安装请用 install.js')
  const old=fs.readFileSync(file,'utf8')
  const clean=old.replace(/^\uFEFF/,'')
  const {doc,cfg}=parse(clean)
  check(Array.isArray(cfg?.args)&&cfg.args.length===2&&cfg.args[1]==='mcp'&&
    typeof cfg.args[0]==='string'&&path.isAbsolute(cfg.args[0])&&
    typeof cfg.command==='string'&&/^node(?:\.exe)?$/i.test(path.basename(cfg.command))&&
    !cfg.url&&(!cfg.type||cfg.type==='stdio')&&typeof cfg.env?.INSIGHT_HOME==='string'&&path.isAbsolute(cfg.env.INSIGHT_HOME),
    '未识别已安装的 npuscout，未覆盖。首次安装请用 install.js')
  function render(entry){
    const next=structuredClone(cfg)
    next.args[0]=entry
    next.command=process.execPath
    let text
    if(options.dsh||parse===codex){
      // Only change the installer-generated pair. Reject ambiguous edits and reparse the entire document.
      const lines=clean.split('\n')
      const sep=options.dsh?': ':' = '
      const indices=lines.flatMap((line,i)=>
        line.trim()==='command'+sep+JSON.stringify(cfg.command)&&
        lines[i+1]?.trim().startsWith('args'+sep)&&lines[i+1].includes(JSON.stringify(cfg.args[0]))?[i]:[])
      check(indices.length===1,'启动配置非标准或不唯一，请手动合并')
      const i=indices[0]
      lines[i]=lines[i].replace(JSON.stringify(cfg.command),()=>JSON.stringify(next.command))
      lines[i+1]=lines[i+1].replace(JSON.stringify(cfg.args[0]),()=>JSON.stringify(entry))
      text=lines.join('\n')
    }
    Object.assign(cfg,next)
    text??=JSON.stringify(doc,null,2)+'\n'
    check(isDeepStrictEqual(parse(text).doc,doc),'配置变更校验失败')
    return (old.startsWith('\uFEFF')?'\uFEFF':'')+text
  }
  return {file,old,cfg,render}
}

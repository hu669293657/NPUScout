import fs from 'node:fs'
import path from 'node:path'
import os from 'node:os'
import {createRequire} from 'node:module'
import {isDeepStrictEqual} from 'node:util'

// DSH profile patches are ordered YAML sequences. Keep unrelated text byte-for-byte.
export function profileFor(name){
  if(!['desktop','web','headless','tui'].includes(name)) throw Error('请明确选择 desktop、web、headless 或 tui')
  const home=process.env.DSH_HOME||path.join(os.homedir(),'.dsh')
  if(!path.isAbsolute(home)) throw Error('DSH_HOME 需要绝对路径')
  const target=path.join(home,'profiles',name,'cordis.patch.yml')
  if(!fs.existsSync(target)) throw Error('未发现对应的 DSH profile，先启动该客户端。可用生成的 dsh.patch.yml 临时接入')
  return target
}
export function addDshPatch(file,old,patch,checkProfile=true){
  const modules=path.resolve(path.dirname(file),'../node_modules')
  const require=createRequire(import.meta.url)
  if(!fs.existsSync(path.join(modules,'@deepseek-ai/dsh-mcp-client/package.json'))) throw Error('未找到 DSH 的 MCP 模块，未写入。请检查 DSH 运行环境')
  let yaml
  try { yaml=require(path.join(modules,'yaml')) }
  catch { throw Error('缺少 DSH 自带的 YAML 解析器。请手动使用 dsh.patch.yml') }
  function parse(text){
    try{
      const doc=yaml.parseDocument(text,{logLevel:'silent'})
      if(doc.errors.length||doc.warnings.length)throw Error()
      const rows=doc.toJS({maxAliasCount:50})??[]
      if(!Array.isArray(rows))throw Error()
      return rows
    }catch{throw Error('DSH 配置非标准或含特殊标签，未覆盖。请手动检查配置')}
  }
  const before=parse(old), addition=parse(patch)
  if(checkProfile){
    const dir=path.dirname(file)
    const manifest=path.join(dir,'package.json')
    const deps=fs.existsSync(manifest)?JSON.parse(fs.readFileSync(manifest,'utf8')).dependencies:{}
    for(const name of Object.keys(deps||{}).filter(n=>/npuscout/i.test(n))){
      if(!/^(?:@[a-z0-9_-]+\/)?[a-z0-9_.-]+$/i.test(name))throw Error('请检查 DSH 已有的接入包')
      const layer=path.join(dir,'node_modules',name,'cordis.patch.yml')
      if(fs.existsSync(layer)){
        const rows=parse(fs.readFileSync(layer,'utf8'))
        const prior=rows.flatMap(row=>Array.isArray(row?.insert)?row.insert:[]).filter(e=>e?.config?.serverName==='npuscout')
        if(prior.length===1&&prior[0].name===addition[0].insert[0].name){
          const {failOnStartupError,...config}=prior[0].config
          if(isDeepStrictEqual(config,addition[0].insert[0].config))return null
        }
      }
      throw Error('DSH 已有 '+name+' 接入包，未重复注册。请核对已有版本后再迁移。')
    }
  }
  const items=before.flatMap(row=>[row,...(Array.isArray(row?.insert)?row.insert:[])])
  const prior=items.filter(row=>row?.id==='mcp-npuscout'||row?.config?.serverName==='npuscout')
  if(prior.length===1 && isDeepStrictEqual(prior[0],addition[0].insert[0]))return null
  if(prior.length||/\bnpuscout\b/i.test(JSON.stringify(before)))throw Error('当前 DSH profile 已有不同的 npuscout，未覆盖')
  const shared=path.resolve(path.dirname(file),'../../cordis.patch.yml')
  if(fs.existsSync(shared)&&/\bnpuscout\b/i.test(fs.readFileSync(shared,'utf8')))throw Error('DSH 全局层已有 npuscout，避免重复注册')
  const base=before.length?old:old.replace(/^\s*\[\s*\]\s*$/m,'')
  const next=base+'\n'+patch
  if(!isDeepStrictEqual(parse(next),before.concat(addition)))throw Error('DSH 配置合并校验失败，未写入')
  return next
}

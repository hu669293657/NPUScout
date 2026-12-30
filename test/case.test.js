import { test, after } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import os from 'node:os'
import { execFileSync } from 'node:child_process'

const base=fs.mkdtempSync(path.join(os.tmpdir(),'npuscout-case-'))
process.env.INSIGHT_HOME=path.join(base,'db')
process.env.INSIGHT_INPUT_ROOTS=base
after(()=>fs.rmSync(base,{recursive:true,force:true}))
const { invoke, validateCaseNotes }=await import('../core/protocol.js')
const { buildCase }=await import('../core/case.js')
const { root }=await import('../core/local.js')
const sample=path.join(base,'run.log')
fs.writeFileSync(sample,'before 100 ms\nafter 20 ms\n')
const step=(c,name,data)=>invoke('insight_'+name,{case_id:c.case_id,revision:c.revision,...data})
const rc={title:'同步阻塞',confidence:'confirmed',evidence:['E001'],impact:'等待增加',fix:'调整同步',risk:'复核正确性',verification:'同负载复测'}
const notes={
  profile:{symptom:'<script>slow</script>',scope:'单机'},
  causes:[{id:'R001',severity:'P1',reason:'关键路径',causal_links:['阻塞','耗时增加']}],
  retrospective:[{kind:'工具',issue:'重复计数',correction:'按实例去重',prevention:'增加断言'}],
  golden_path:[{check:'比较耗时',next:'核实同步',evidence:['E001']}]
}
const review={action:'conclude',summary:'完成',root_causes:[rc],case_notes:notes}
async function submit(missing_data=[]){
  const c=await invoke('insight_analyze',{message:'test',data_paths:[sample]})
  const p=await step(c,'plan',{tasks:[{skill:'generic',objective:'对照',reason:'合成数据'}]})
  const taken=await step(p,'claim',{task_id:p.ready[0].task_id,owner:'case-test'})
  return step(taken,'submit',{task_id:taken.claimed.task_id,lease_id:taken.claimed.lease_id,status:'completed',findings:['对照'],missing_data,
    evidence:['before 100 ms','after 20 ms'].map((excerpt,i)=>({origin:'file',summary:excerpt,
      file:sample,location:String(i+1),excerpt,metric_name:'latency',metric_value:i?'20':'100',metric_unit:'ms'}))})
}
test('专项 P0 优先级和指标通过协议往返，未补资料不能结案',async()=>{
  const c=await submit([{name:'对端数据',reason:'定位',priority:'P0'}])
  assert.equal(c.evidence[0].metric.value,100)
  assert.equal(c.missing[0].priority,'P0')
  await assert.rejects(step(c,'review',review),/关键缺失/)
})
test('自动导出三级格式、HTML 转义、历史重生成不改修订号',async()=>{
  const c=await step(await submit(),'review',review)
  const read=f=>fs.readFileSync(f,'utf8')
  assert.equal(JSON.parse(read(c.case_files.json)).maturity,'L2')
  assert.match(read(c.case_files.md),/E001/)
  assert.ok(!read(c.case_files.html).includes('<script>'))
  const out=JSON.parse(execFileSync(process.execPath,[path.join(root,'bin/npuscout.js'),'case',c.case_id]))
  assert.notEqual(out.case_files.json,c.case_files.json)
  assert.equal(out.maturity,'L2')
  assert.equal((await invoke('insight_status',{case_id:c.case_id})).revision,c.revision)
})
test('L3 要求独立复测证据和前后实测',async()=>{
  const c=await submit()
  const n=structuredClone(notes)
  n.causes[0].result={status:'有效',action:'调整同步',conditions:'同负载',before:'100 ms',after:'20 ms',evidence:['E001']}
  await assert.rejects(step(c,'review',{...review,case_notes:n}),/独立复测/)
  n.causes[0].result.evidence=['E002']
  const done=await step(c,'review',{...review,case_notes:n})
  assert.equal(JSON.parse(fs.readFileSync(done.case_files.json)).maturity,'L3')
})
test('按 P0 至 P3 排序并保留根因绑定，拒绝历史证据和重复 ID',()=>{
  const c={status:'concluded',conclusion:{rootCauses:[0,1].map(()=>({...rc,evidenceIds:['E001']})),contradictions:[]},
    evidence:{items:[{id:'E001',source:{},origin:'file'}]},missing:{items:[]}}
  const n=structuredClone(notes)
  n.causes.push({...n.causes[0],id:'R002',severity:'P0',label:'首要问题'})
  validateCaseNotes(n)
  const model=buildCase(c,n)
  assert.equal(model.root_causes[0].id,'R002')
  assert.equal(model.root_causes[0].title,'首要问题')
  assert.equal(buildCase(c).maturity,'L1')
  c.evidence.items[0].historical=true
  assert.throws(()=>buildCase(c,n),/历史证据/)
  n.causes[1].id='R001'
  assert.throws(()=>buildCase(c,n),/重复/)
})

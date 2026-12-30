import { test, after } from 'node:test'
import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import os from 'node:os'
import path from 'node:path'
import fs from 'node:fs'

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'npuscout-leases-'))
process.env.INSIGHT_HOME = path.join(dir, 'db')
process.env.INSIGHT_INPUT_ROOTS = dir
after(() => fs.rmSync(dir, { recursive: true, force: true }))
const { invoke } = await import('../core/protocol.js')
const { runDiagnosis } = await import('../core/host.js')
const { root } = await import('../core/local.js')
const [A, B] = ['A.log','B.log'].map(name => {
  const file = path.join(dir,name)
  fs.writeFileSync(file, name)
  return file
})
const item = (ref, input, extra = {}) => ({
  ref, skill: 'issue-analyzer', input_paths: [input], objective: '查日志', reason: '样本', ...extra,
})
const pair = [item('A', A), item('B', B)]
const both = item('AB', A, { objective:'合并', depends_on: ['A','B'] })
const begin = () => invoke('insight_analyze', { message:'并发测试', data_paths:[A,B] })
const args = (s, data) => ({ case_id: s.case_id, revision: s.revision, ...data })
const call = (s, op, data) => invoke('insight_' + op, args(s,data))
const status = s => invoke('insight_status', { case_id: s.case_id })
const plan = async (tasks, options) => call(await begin(),'plan',{ tasks,...options })
const take = (s, id = s.ready[0].task_id) => call(s,'claim',{ task_id:id, owner:'main' })
const auth = s => ({ task_id:s.claimed.task_id, lease_id:s.claimed.lease_id })
const finish = (s, holder = s, extra) => call(s,'submit',{
  ...auth(holder), status:'completed', findings:['ok'], ...extra,
})
const heavy = pair.map(t => ({...t, skill:'cluster-analysis'}))
const done = id => ({ execution:{mode:'subagent',agent_id:id,assessment:'只检查输入'} })
const exec = promisify(execFile)

test('跨进程竞争同一任务只有一人取得租约，重复领取与无凭据写入失败', async () => {
  const p = await plan([pair[0]])
  const results = await Promise.allSettled(['owner1','owner2'].map(owner => exec(process.execPath,
    [path.join(root,'bin/insight.js'),'claim',JSON.stringify(args(p,{owner,task_id:'T01'}))],
    { windowsHide:true })))
  assert.equal(results.filter(r=>r.status==='fulfilled').length,1)
  const winner = JSON.parse(results.find(r=>r.status==='fulfilled').value.stdout)
  const now = await status(p)
  assert.equal(now.revision,3)
  assert.deepEqual(now.running,winner.running)
  assert.equal(now.status,'analyzing')
  assert.equal(now.ready.length,0)
  assert.ok(!JSON.stringify(now).includes(winner.claimed.lease_id))
  await assert.rejects(take(now,'T01'),/不可领取/)
  await assert.rejects(finish(now,winner,{lease_id:'wrong'}),/租约/)
  await assert.rejects(call(now,'heartbeat',{task_id:'T01',lease_id:'wrong'}),/租约/)
  await assert.rejects(call(now,'review',{action:'pause',summary:'不能提前复核'}),/就绪/)
  await assert.rejects(call(now,'analyze',{message:'补数据'}),/cancel_running/)
  const cancelled = await call(now,'analyze',{message:'重新规划',cancel_running:true})
  assert.equal(cancelled.tasks[0].status,'cancelled')
  await assert.rejects(finish(cancelled,winner),/租约/)
})

test('同 Skill 不同输入按 ref 解析依赖，乱序提交、满载限流与跨轮复用', async () => {
  const p = await plan([...pair,both],{max_parallel:2})
  assert.deepEqual(p.tasks[2].depends_on,['T01','T02'])
  const first = await take(p), second = await take(first)
  assert.equal(second.running.length,2)
  assert.equal(second.ready.length,0)
  await assert.rejects(finish(second,first,{task_id:'T02'}),/租约/)
  const waiting = await finish(second)
  assert.equal(waiting.status,'analyzing')
  assert.equal(waiting.ready.length,0)
  const next = await finish(waiting,first)
  assert.equal(next.ready[0].ref,'AB')
  const reviewed = await finish(await take(next))
  const r = await call(reviewed,'review',{action:'dispatch',summary:'第二轮'})
  const again = await call(r,'plan',{tasks:[...[...pair].reverse(),both]})
  assert.deepEqual(again.tasks.at(-1).depends_on,['T01','T02'])
  assert.equal(again.ready[0].task_id,'T04')
  assert.equal(again.tasks.length,4)
})

test('同名歧义、重复工作、非法上限及成环依赖拒绝整份计划',async()=>{
  await assert.rejects(plan([...pair,{...both,depends_on:['issue-analyzer']}]),/ref/)
  await assert.rejects(plan([pair[0],{...pair[0],ref:'copy'}]),/重复任务/)
  await assert.rejects(plan([item('A',A),item('A',B)]),/ref/)
  await assert.rejects(plan([item('A',A,{depends_on:['B']}),item('B',B,{depends_on:['A']})]),/环/)
  await assert.rejects(plan(pair,{max_parallel:4}),/max_parallel/)
  await assert.rejects(plan(pair,{max_parallel:1,heavy_limit:2}),/heavy_limit/)
  await assert.rejects(plan([item('A',A,{timeout_seconds:0})]),/timeout_seconds/)
  await assert.rejects(plan([item('A',A,{max_retries:4})]),/max_retries/)
})

test('默认单重型，独立输入才可提升，同源重型和全局上限持续生效',async()=>{
  assert.equal((await take(await plan(heavy))).ready.length,0)
  const p = await plan([...heavy,{...heavy[0],objective:'二次分析',ref:'A2'}],{heavy_limit:3})
  assert.equal(p.ready.length,2)
  const a = await take(p)
  assert.deepEqual(a.ready.map(t=>t.ref),['B'])
  assert.equal((await take(a)).ready.length,0)
  assert.equal((await take(await plan(pair,{max_parallel:1}))).ready.length,0)
})

test('续租、超时恢复、拒绝迟到结果和旧 Agent、重试隔离与耗尽取消下游',async t=>{
  let clock = Date.now()
  t.mock.method(Date,'now',()=>clock)
  const p = await plan([{...heavy[0],timeout_seconds:10},item('end',B,{depends_on:['A']})])
  const one = await take(p)
  clock += 6000
  const extended = await call(one,'heartbeat',{...auth(one),agent_id:'child1'})
  assert.ok(extended.running[0].expires_at > one.running[0].expires_at)
  clock += 5000
  assert.equal((await status(p)).running.length,1)
  clock += 5000
  await assert.rejects(finish(extended,one,done('child1')),/revision/)
  const retry = await status(p)
  assert.equal(retry.tasks[0].history[0].status,'timeout')
  assert.equal(retry.tasks[0].history[0].duration_ms,16000)
  assert.equal(retry.tasks[1].status,'pending')
  const two = await take(retry)
  assert.notEqual(two.claimed.lease_id,one.claimed.lease_id)
  assert.notEqual(two.claimed.job.output_dir,one.claimed.job.output_dir)
  await assert.rejects(finish(two,one,done('child1')),/租约/)
  await assert.rejects(call(two,'heartbeat',{...auth(two),agent_id:'child1'}),/不能复用/)
  clock += 10000
  const r = await status(two)
  assert.equal(r.status,'reviewing')
  assert.deepEqual(r.tasks.map(x=>x.status),['timeout','cancelled'])
  assert.equal(r.tasks[0].history.length,2)
  assert.equal((await status(r)).revision,r.revision)
  const final = await call(r,'review',{action:'pause',summary:'重试耗尽'})
  for (const file of Object.values(final.report_files)) {
    const content = fs.readFileSync(file,'utf8')
    assert.ok(!content.includes(one.claimed.lease_id))
    assert.ok(!content.includes(two.claimed.lease_id))
    assert.match(content,/child1/)
  }
})

test('宿主确实并行启动独立专项，串行提交后再启动下游', {timeout:10000}, async()=>{
  const started = [], submitted = []
  let unblock
  const gate = new Promise(resolve=>{unblock=resolve})
  const r = await runDiagnosis(await begin(),{
    plan:()=>({ tasks:[...heavy,{...both,skill:'prof-compare'}],heavy_limit:2 }),
    spawnAgent(job) {
      assert.equal(job.lease_id,undefined)
      started.push(job.ref)
      if (started.length===2) unblock()
      if (job.ref==='AB') assert.deepEqual([...submitted].sort(),['A','B'])
      return { id:'child-'+job.ref, async wait({heartbeat}) {
        await gate
        await heartbeat()
        return {task_id:job.task_id,status:'completed',findings:['ok']}
      }}
    },
    assess:job=>{submitted.push(job.ref);return '已检查'},
    review:()=>({action:'pause',summary:'测试结束'}),
  })
  assert.deepEqual(started,['A','B','AB'])
  assert.ok(r.tasks.every(t=>t.status==='completed'))
  assert.equal(r.running.length,0)
  assert.equal(JSON.parse(fs.readFileSync(r.report_files.json)).parallelism.maxConcurrent,2)
})

test('先完成的任务直接放行下游，不等待无关的慢任务', {timeout:10000}, async()=>{
  const events = []
  let release
  const slow = new Promise(resolve => { release = resolve })
  const tasks = [...pair, item('C',A,{objective:'下游',depends_on:['A']})]
    .map(task => ({...task, delegate:true, timeout_seconds:4, max_retries:0}))
  const final = await runDiagnosis(await begin(), {
    plan:()=>({tasks, max_parallel:2}),
    spawnAgent(job) {
      events.push('start-' + job.ref)
      if (job.ref === 'C') release()
      return { id:job.ref, async wait() {
        if (job.ref === 'B') await slow
        events.push('end-' + job.ref)
        return {task_id:job.task_id,status:'completed',findings:['ok']}
      } }
    },
    assess:()=> '已核对', review:()=>({action:'pause',summary:'已检查'}),
  })
  assert.ok(events.indexOf('start-C') < events.indexOf('end-B'))
  assert.ok(final.tasks.every(t => t.status === 'completed'))
})

test('无响应子会话触发宿主计时器，取消后新会话完成', {timeout:10000}, async()=>{
  const log = []
  const r = await runDiagnosis(await begin(),{
    plan:()=>({tasks:[{...heavy[0],timeout_seconds:1}]}),
    spawnAgent(j) {
      log.push(j.attempt)
      return { id:'agent-'+j.attempt, cancel:()=>log.push('stop'),
        wait:()=>j.attempt===1 ? new Promise(()=>{}) : {task_id:j.task_id,status:'completed',findings:['已重试']} }
    },
    assess:()=> '复核完成',
    review:()=>({action:'pause',summary:'结束'}),
  })
  assert.deepEqual(log,[1,'stop',2])
  assert.deepEqual(r.tasks[0].history.map(x=>x.status),['timeout','completed'])
})

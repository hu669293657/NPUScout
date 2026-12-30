import { test, after } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import os from 'node:os'
import { execFileSync } from 'node:child_process'

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'npuscout-prof-'))
process.env.INSIGHT_HOME = path.join(tmp, 'cases')
process.env.INSIGHT_INPUT_ROOTS = tmp
after(() => fs.rmSync(tmp, { recursive: true, force: true }))
const { invoke } = await import('../core/protocol.js')
const { runDiagnosis } = await import('../core/host.js')
const { root } = await import('../core/local.js')
const file = path.join(tmp, 'step_trace_time.csv'), log = path.join(tmp, 'device.log')
fs.writeFileSync(file, 'step,computing\n2,1000\n')
fs.writeFileSync(log, 'test')
const spec = (skill, other = {}) => ({ skill, reason: '专项测试', objective: '对比计算耗时', ...other })
const cluster = spec('cluster-analysis')
const single = spec('prof-compare')
const start = (data_paths = [file]) => invoke('insight_analyze', { message: '主会话的其他信息', data_paths })
const write = (s, op, args) => invoke('insight_' + op, { case_id: s.case_id, revision: s.revision, ...args })
const plan = (s, ...tasks) => write(s, 'plan', { tasks })
const get = s => invoke('insight_status', { case_id: s.case_id })
const read = f => fs.readFileSync(f, 'utf8')
const meta = id => ({ mode: 'subagent', agent_id: id, assessment: '只支持本窗口' })
const take = s => write(s, 'claim', { task_id: s.ready[0].task_id, owner: 'test' })
const submit = async (p, fields = {}) => {
  const s = p.claimed ? p : await take(p)
  return write(s, 'submit', { task_id: s.claimed.task_id, lease_id: s.claimed.lease_id,
    status: 'completed', findings: ['检查完成'], ...fields })
}

test('MCP 返回单任务隔离指令，CLI 恢复同一任务，附加委派只作用于指定输入', async () => {
  const s = await start([file, log])
  const tasks = [spec('issue-analyzer', { input_paths: [log] }), spec('ascend-dump-analyzer', { input_paths: [file] }),
    spec('ibmc-analyzer', { input_paths: [log], delegate: true })]
  const request = { jsonrpc: '2.0', id: 1, method: 'tools/call', params: {
    name: 'insight_plan', arguments: { case_id: s.case_id, revision: s.revision, tasks },
  } }
  const cli = path.join(root, 'bin/npuscout.js')
  const rpc = JSON.parse(execFileSync(process.execPath, [cli, 'mcp'], { input: JSON.stringify(request) + '\n' }))
  const p = JSON.parse(rpc.result.content[0].text)
  assert.deepEqual(p.ready.map(j => j.execution_mode), ['host', 'subagent', 'subagent'])
  assert.equal(p.ready[0].assignment, undefined)
  const q = await write(p, 'claim', { task_id: p.ready[1].task_id, owner: 'cli' })
  const a = q.claimed.job.assignment
  assert.deepEqual(a.input_paths, [file])
  assert.ok(!JSON.stringify(a).includes('device.log'))
  assert.ok(!JSON.stringify(a).includes(s.problem))
  assert.equal(a.revision, undefined)
  assert.equal(a.allow_delegation, false)
  assert.match(a.instructions, /禁止再创建子 Agent/)
  const restored = JSON.parse(execFileSync(process.execPath, [cli, 'status', s.case_id]))
  assert.deepEqual(restored.ready, q.ready)
  assert.deepEqual(restored.running, q.running)
  assert.ok(!JSON.stringify(restored).includes(q.claimed.lease_id))
})

test('宿主按每项新任务新建子 Agent，主专家审查、串行写入、综合出报', async () => {
  const events = []
  const final = await runDiagnosis(await start(), {
    plan: () => ({ tasks: [cluster, single] }),
    async spawnAgent(a) {
      events.push('spawn ' + a.task_id)
      assert.equal(a.allow_delegation, false)
      assert.ok(fs.existsSync(a.skill_file))
      const out = path.join(a.output_dir, 'metrics.txt')
      fs.writeFileSync(out, a.task_id + ' step 2')
      return { id: 'child-' + a.task_id, wait: async () => ({
        task_id: a.task_id, status: 'completed', findings: ['同一窗口'],
        execution: meta('伪造'), case_id: 'other', action: 'conclude', revision: 99,
        evidence: [{ origin: 'tool', summary: 'step 2', location: '1', excerpt: 'step 2', file: out }],
        hypotheses: [{ text: '待复核' }], output_files: [out],
        recommended_next_skills: [{ name: 'cpu-host-performance', reason: '补证' }],
      }) }
    },
    assess(job, result, state) {
      assert.equal(result.execution, undefined)
      events.push('assess ' + job.task_id + ' ' + state.revision)
      return '限定为 step 2 <test>'
    },
    review(state) {
      events.push('review ' + state.revision)
      assert.deepEqual(state.evidence.map(e => e.source.agentId), ['child-T01', 'child-T02'])
      assert.equal(state.tasks[0].hypotheses[0].text, '待复核')
      assert.equal(state.tasks[0].recommended_next_skills[0].name, 'cpu-host-performance')
      return { action: 'conclude', summary: '仅验证两项结果覆盖同一步',
        confirmed: [{ title: '两项覆盖 step 2', evidence: ['E001','E002'] }] }
    },
  })
  assert.deepEqual(events, ['spawn T01','assess T01 4','spawn T02','assess T02 7','review 8'])
  assert.equal(final.status, 'concluded')
  const report = JSON.parse(read(final.report_files.json))
  assert.equal(report.subagents[1].result.agent_id, 'child-T02')
  assert.equal(report.subagents[0].execution.mode, 'subagent')
  assert.match(read(final.report_files.md), /主专家复核/)
  assert.match(read(final.report_files.html), /限定为 step 2 &lt;test&gt;/)
  assert.ok(fs.existsSync(final.case_files.html))
})

test('拒绝缺少复核、复用子会话、越界产物及虚构回退', async () => {
  const p = await take(await plan(await start(), cluster, single))
  await assert.rejects(submit(p), /assessment/)
  await assert.rejects(submit(p, { execution: meta(' ') }), /Agent ID/)
  await assert.rejects(submit(p, { execution: meta('agent'), output_files: [log] }), /产物/)
  const q = await take(await submit(p, { execution: meta('agent') }))
  await assert.rejects(submit(q, { execution: meta('agent') }), /不能复用/)
  await assert.rejects(submit(q, { execution: { mode: 'host_fallback', assessment: '无证据' } }), /回退/)
  assert.equal((await get(q)).revision, q.revision)
})

test('宿主不支持子会话时仅显式回退，保留限制和回退记录', async () => {
  const p = await plan(await start([log]), spec('cluster-compare', { delegate: false }))
  await assert.rejects(runDiagnosis(p, { assess: () => '无结果' }), /回退原因/)
  const state = await runDiagnosis(p, {
    fallbackReason: '当前宿主无子会话 API',
    executeLocal: job => ({ task_id: job.task_id, status: 'partial', limitations: ['无比对数据'] }),
    assess: () => '数据不足',
    review: () => ({ action: 'pause', summary: '等待新线索' }),
  })
  assert.equal(state.tasks[0].execution.mode, 'host_fallback')
  assert.match(read(state.report_files.md), /当前宿主无子会话 API/)
})

test('子 Agent 返回错号不写库，等待出错作为失败提交，主专家复核', async () => {
  const p = await plan(await start(), cluster)
  await assert.rejects(runDiagnosis(p, {
    spawnAgent: () => ({ id: 'a', wait: () => ({ task_id: 'T99' }) }),
    assess: () => assert.fail('不应复核错号任务'),
  }), /task_id/)
  assert.equal((await get(p)).tasks[0].findings, undefined)
  const result = await runDiagnosis(await plan(await start(), cluster), {
    spawnAgent: () => ({ id: 'b', wait: () => { throw Error('执行中断') } }),
    assess: () => '没有结果', review: () => ({ action: 'pause', summary: '暂停' }),
  })
  assert.equal(result.tasks[0].status, 'failed')
  assert.deepEqual(result.tasks[0].limitations, ['执行中断'])
})

test('前置等待补数时跳过下游并追问，完成后可跨轮复用依赖', async () => {
  const b = spec('cpu-host-performance', { depends_on: [cluster.skill] })
  const p = await plan(await start(), cluster, b)
  const r = await submit(p, { execution: meta('one'), status: 'waiting_for_data',
    missing_data: [{ name: '对端', reason: '补证' }] })
  assert.equal(r.tasks[1].status, 'cancelled')
  assert.equal((await write(r, 'review', { action: 'ask_user', summary: '补资料' })).status, 'waiting_for_data')
  const s = await submit(await plan(await start(), cluster), { execution: meta('first') })
  const next = await write(s, 'review', { action: 'dispatch', summary: '要补证' })
  const q = await plan(next, cluster, b)
  assert.deepEqual(q.ready.map(j => j.skill), [b.skill])
  assert.equal(q.tasks.length, 2)
  assert.equal(q.ready[0].task_id, 'T02')
})

import { test, after } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import os from 'node:os'
import { execFileSync } from 'node:child_process'
const base = fs.mkdtempSync(path.join(os.tmpdir(), 'insight-test-'))
process.env.INSIGHT_HOME = path.join(base, 'case db')
process.env.INSIGHT_INPUT_ROOTS = base
after(() => fs.rmSync(base, { recursive: true, force: true }))
const { invoke } = await import('../core/protocol.js')
const { root, openStore } = await import('../core/local.js')
const { buildTasks, normalizeRoute } = await import('../core/planner.js')
const file = path.join(base, '通信 日志.log')
fs.writeFileSync(file, 'INFO 测试\nERROR HCCL timeout rank=3\n')
const task = { skill: 'issue-analyzer', objective: '排查通信超时', reason: 'plog' }
const row = { origin: 'file', file, summary: '超时', location: '2', excerpt: 'HCCL timeout' }
const start = () => invoke('insight_analyze', { message: '训练中断', data_paths: [file] })
const step = async (c, op, args = {}) =>
  invoke('insight_' + op, { case_id: c.case_id, revision: c.revision, ...args })
const planned = async () => step(await start(), 'plan', { tasks: [task] })
const take = c => step(c, 'claim', { task_id: c.ready[0].task_id, owner: 'test' })
const submit = async (state, e = row) => {
  const c = state.claimed ? state : await take(state)
  return step(c, 'submit', { task_id: c.claimed.task_id, lease_id: c.claimed.lease_id,
    status: 'completed', findings: ['发现超时'], evidence: [e] })
}
const review = {
  action: 'conclude',
  summary: '出现超时，根因不明。',
  confirmed: [{ title: '日志记录超时', evidence: ['E001'] }],
}

test('七个 Skill 均能分配任务、读取指令并产生隔离输出目录', async () => {
  const { skills } = await invoke('insight_skills')
  assert.equal(skills.length, 7)
  let c = await step(await start(), 'plan', { tasks: skills.map((s) => ({ ...task, skill: s.name })) })
  const dirs = new Set()
  while (c.ready?.length) {
    c = await take(c)
    const r = c.claimed.job
    assert(fs.readFileSync(r.skill_file, 'utf8').includes(r.skill))
    assert(fs.statSync(r.output_dir).isDirectory())
    dirs.add(r.output_dir)
    const provenance = r.execution_mode === 'subagent'
      ? { execution: { mode: 'host_fallback', fallback_reason: '单测无宿主', assessment: '只检查调度' } }
      : {}
    c = await step(c, 'submit', { task_id: r.task_id, lease_id: c.claimed.lease_id, status: 'partial', limitations: ['测试只检查调度'], ...provenance })
  }
  assert.equal(dirs.size, 7)
  assert.equal(c.status, 'reviewing')
})
test('跨进程续诊和报告历史', async () => {
  let c = await submit(await planned())
  assert.equal(c.evidence[0].origin, 'file')
  c = await step(c, 'review', {
    action: 'ask_user',
    summary: '需补充日志',
    missing_data: [{ name: '对端日志', reason: '对齐时间', priority: 'P0' }],
  })
  const first = c.report_files.html
  assert.equal(c.status, 'waiting_for_data')
  c = JSON.parse(
    execFileSync(process.execPath, [path.join(root, 'bin/insight.js'), 'status', c.case_id], {
      encoding: 'utf8',
    }),
  )
  c = await step(c, 'analyze', {
    message: '没有对端日志',
    resolutions: [{ id: 'M001', status: 'unavailable', note: '用户说明' }],
  })
  c = await step(c, 'plan', { tasks: [task] })
  assert.equal(c.status, 'reviewing')
  assert.equal(c.tasks.length, 1)
  c = await step(c, 'review', review)
  assert.equal(c.status, 'concluded')
  assert.notEqual(c.report_files.html, first)
  assert(fs.existsSync(first))
  for (const f of Object.values(c.report_files)) assert(fs.readFileSync(f, 'utf8').includes('E001'))
  assert(fs.readFileSync(c.report_files.html, 'utf8').includes('日志记录超时'))
})
test('拒绝阶段错误、过期写入和重复提交', async () => {
  const p = await take(await planned())
  await assert.rejects(step(p, 'review', review), /就绪/)
  const results = await Promise.allSettled([submit(p), submit(p)])
  assert.equal(results.filter((r) => r.status === 'fulfilled').length, 1)
  await assert.rejects(submit(p), /revision/)
  const db = await openStore()
  try {
    const c = db.get(p.case_id),
      old = c.revision
    db.save(c, old)
    assert.throws(() => db.save(c, old), /其他客户端/)
  } finally {
    db.close()
  }
})
test('错行、越权引用、错误编号和假确认均被阻止', async () => {
  for (const bad of [
    { ...row, location: '1' },
    { ...row, file: path.join(root, 'examples/plog/device-3.log') },
    { ...row, origin: 'tool', excerpt: '伪造' },
  ]) {
    const c = await submit(await planned(), bad)
    assert.equal(c.evidence[0].origin, 'agent_inference')
    await assert.rejects(step(c, 'review', review), /等级/)
    await assert.rejects(
      step(c, 'review', { ...review, confirmed: [{ title: '错号', evidence: ['E099'] }] }),
      /编号/,
    )
  }
})
test('记录变化后旧证据失效', async () => {
  const p = path.join(base, 'change.log')
  fs.copyFileSync(file, p)
  let c = await invoke('insight_analyze', { message: '异常', data_paths: [p] })
  c = await submit(await step(c, 'plan', { tasks: [task] }), { ...row, file: p })
  fs.appendFileSync(p, 'changed')
  await assert.rejects(step(c, 'review', review), /输入已变化/)
  c = await step(c, 'analyze', { message: '已更新日志' })
  assert(c.evidence[0].historical)
  assert.equal((await step(c, 'plan', { tasks: [task] })).status, 'analyzing')
})
test('依赖失败后跳过后续，阻止循环依赖', async () => {
  const a = { ...task, skill: 'cluster-analysis', depends_on: [task.skill] }
  const c = await start()
  await assert.rejects(step(c, 'plan', { tasks: [a, { ...task, depends_on: [a.skill] }] }), /环/)
  let s = await step(c, 'plan', { tasks: [task, a] })
  assert.equal(s.ready.length, 1)
  s = await take(s)
  s = await step(s, 'submit', { task_id: 'T01', lease_id: s.claimed.lease_id, status: 'failed', limitations: ['无权限'] })
  assert.equal(s.tasks[1].status, 'cancelled')
})
test('无进展停止并避免无限循环', async () => {
  let c = await start()
  for (let i = 0; i < 2; i++) {
    c = await step(c, 'plan', { tasks: [] })
    c = await step(c, 'review', { summary: '暂无进展', action: 'dispatch' })
  }
  assert.equal(c.status, 'paused')
})
test('Skill 摘要变化时失效', () => {
  const route = normalizeRoute({ selected_skills: [{ name: 'example', objective: 'x' }] })
  const p = {
    route,
    caseInputs: [],
    config: { version: '1', maxSkillsPerRound: 2 },
    dataResult: { items: [] },
    plan: { tasks: [] },
    registry: new Map([['example', { digest: 'v1' }]]),
  }
  const t = buildTasks(p).tasks[0]
  t.status = 'completed'
  p.plan.tasks.push(t)
  assert.equal(buildTasks(p).reused.length, 1)
  p.registry.get('example').digest = 'v2'
  assert.equal(buildTasks(p).tasks.length, 1)
})
test('输入目录限制与 MCP 协议错误处理', async () => {
  await assert.rejects(invoke('insight_analyze', { message: '无权限', data_paths: [root] }), /允许/)
  const req = (id, method, params = {}) => JSON.stringify({ jsonrpc: '2.0', id, method, params })
  const input =
    [
      req(1, 'initialize', { protocolVersion: '2025-06-18' }),
      req(undefined, 'notifications/initialized'),
      req(2, 'tools/list'),
      req(3, 'tools/call', { name: 'insight_submit', arguments: {} }),
      req(4, 'tools/call', { name: 'insight_skills' }),
    ].join('\n') + '\n'
  const messages = execFileSync(process.execPath, [path.join(root, 'bin/insight.js'), 'mcp'], {
    input,
    encoding: 'utf8',
  })
    .trim()
    .split('\n')
    .map((x) => JSON.parse(x))
  assert.equal(messages.length, 4)
  assert.equal(messages[0].result.protocolVersion, '2025-06-18')
  assert.equal(messages[1].result.tools.length, 9)
  assert(messages[2].result.isError)
  assert.equal(JSON.parse(messages[3].result.content[0].text).skills.length, 7)
})

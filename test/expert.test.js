import { test, after } from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import os from 'node:os'

const base = fs.mkdtempSync(path.join(os.tmpdir(), 'npuscout-expert-test-'))
process.env.INSIGHT_HOME = path.join(base, 'db')
process.env.INSIGHT_INPUT_ROOTS = base
after(() => fs.rmSync(base, { recursive: true, force: true }))
const { invoke } = await import('../core/protocol.js')
const { root } = await import('../core/local.js')
const sample = path.join(base, 'input.log')
fs.writeFileSync(sample, 'A delay\nB normal\nA counter\nA repeat\n')
const hypothesis = { text: '队列阻塞', needs: '核对同一队列' }
const spec = { skill: 'issue-analyzer', objective: '核对队列', reason: '查看队列日志' }
const recheck = { ...spec, hypothesis_id: 'H001', recheck: '复查队列 A 的计数器' }
const step = (s, op, args) => invoke('insight_' + op, { case_id: s.case_id, revision: s.revision, ...args })
const start = (args = {}) => invoke('insight_analyze', { message: '队列延迟上升', hypotheses: [hypothesis],
  data_paths: [sample], ...args })
const proof = (n, side = 'supports', id = 'H001') => ({
  origin: 'file', summary: '观察 ' + n, file: sample, location: String(n),
  excerpt: ['A delay', 'B normal', 'A counter', 'A repeat'][n - 1], [side]: [id],
})
const claim = s => step(s, 'claim', { owner: 'expert-test', task_id: s.ready[0].task_id })
const send = (s, evidence, args) => step(s, 'submit', {
  task_id: s.claimed.task_id, lease_id: s.claimed.lease_id, findings: ['观察'], status: 'completed', evidence, ...args })
const plan = (s, ...tasks) => step(s, 'plan', { tasks })
const review = (s, args) => step(s, 'review', { action: 'dispatch', summary: '复核', ...args })
const decision = (evidence, status = 'confirmed') => ({
  hypothesis_decisions: [{ id: 'H001', reason: '按队列区分', evidence, status }],
})
const conclusion = { action: 'conclude', confirmed: [{ title: '存在延迟', evidence: ['E001'] }] }
const cause = { title: '队列阻塞', evidence: ['E001'], confidence: 'confirmed', hypothesis_id: 'H001' }
const first = async (...evidence) => send(await claim(await plan(await start(), spec)), evidence)

test('主专家和专项合并同名假设，未知 H 编号与反向重复提交不改变租约', async () => {
  const s = await claim(await plan(await start(), spec))
  await assert.rejects(send(s, [proof(1, 'supports', 'H999')]), /过期假设/)
  await assert.rejects(send(s, [proof(1), proof(1, 'refutes')]), /反向/)
  const done = await send(s, [proof(1, 'supports', '队列阻塞')], { hypotheses: [
    { text: ' 队列阻塞 ', needs: '核对时钟' }, { text: '其他原因' }] })
  assert.equal(done.hypotheses.length, 2)
  assert.deepEqual(done.hypotheses[0].needs, [hypothesis.needs, '核对时钟'])
  assert.deepEqual(done.hypotheses[0].supporting, ['E001'])
  assert.equal(done.hypotheses[1].id, 'H002')
  assert.equal(done.evidence[0].supports[0], 'H001')
})

test('冲突阻止结案，逐项裁决须覆盖两侧，新增证据后保留原裁决历史', async () => {
  const s = await first(proof(1), proof(2, 'refutes'))
  assert.equal(s.review_queue[0].priority, 'P0')
  await assert.rejects(review(s, { ...conclusion, conflict_resolution: '已处理' }), /裁决/)
  await assert.rejects(review(s, decision(['E001'])), /正反/)
  await assert.rejects(review(s, decision(['CASE-OLD:E001'])), /关联证据/)
  const next = await review(s, decision(['E001', 'E002'], 'refuted'))
  assert.equal(next.hypotheses[0].status, 'refuted')
  const changed = await send(await claim(await plan(next, { ...spec, objective: '分析计数' })), [proof(3)])
  assert.equal(changed.hypotheses[0].status, 'conflicted')
  assert.equal(changed.hypotheses[0].decisions.length, 1)
  assert.equal(changed.hypotheses[0].decision, undefined)
  const done = await review(changed, { ...conclusion, ...decision(['E001','E002','E003']) })
  assert.equal(done.status, 'concluded')
})

test('复核绕过缓存，换摘要复述原行、未回验的推断均不算新观察，可暂缓并重试', async () => {
  const s = await review(await first(proof(1)))
  const t = await claim(await plan(s, recheck))
  assert.deepEqual(t.claimed.job.focus.prior_evidence, ['E001'])
  const fail = await send(t, [{ ...proof(1), summary: '换摘要' }, { ...proof(2), excerpt: '不存在' }])
  assert.equal(fail.rechecks[0].status, 'insufficient')
  await assert.rejects(review(fail, decision(['E001'])), /新增直接证据/)
  await assert.rejects(review(fail, conclusion), /裁决/)
  const retry = await review(fail, decision([], 'deferred'))
  const ok = await send(await claim(await plan(retry, recheck)), [proof(3)])
  assert.equal(ok.rechecks[1].status, 'observed')
  await assert.rejects(review(ok, decision(['E001'])), /引用复核证据/)
  const done = await review(ok, { ...conclusion, ...decision(['E004']) })
  assert.equal(done.hypotheses[0].status, 'confirmed')
})

test('直接证据方向和根因关联不可绕过，复核委派只发送焦点与本任务信息', async () => {
  const s = await first(proof(1, 'refutes'), { ...proof(2), excerpt: '不匹配' })
  await assert.rejects(review(s, decision(['E001','E002'])), /对应方向/)
  const refuted = decision(['E001','E002'], 'refuted')
  await assert.rejects(review(s, { ...refuted, root_causes: [cause] }), /已否决/)
  const { hypothesis_id, ...unbound } = cause
  await assert.rejects(review(s, { ...refuted, root_causes: [unbound] }), /hypothesis_id/)
  const next = await review(s, refuted)
  const t = await claim(await plan(next, { ...recheck, delegate: true }))
  const a = t.claimed.job.assignment
  assert.equal(a.focus.hypothesis_id, hypothesis_id)
  assert.equal(a.focus.question, recheck.recheck)
  assert.doesNotMatch(JSON.stringify(a), /"case_id"|lease_id|history_matches|按队列区分/)
  assert.ok(!JSON.stringify(a).includes(t.claimed.lease_id))
})

test('失败任务的观察不能支持确认', async () => {
  const s = await send(await claim(await plan(await start(), spec)), [proof(1)], { status: 'failed' })
  assert.equal(s.evidence[0].origin, 'agent_inference')
  await assert.rejects(review(s, decision(['E001'])), /对应方向/)
})

test('因果链逐段回验，同一专项的两项任务不构成跨专项结论', async () => {
  const s = await send(await claim(await plan(await review(await first(proof(1))), recheck)), [proof(3)])
  const link1 = { from: '队列阻塞', to: '请求积压', mechanism: '无法出队', evidence: ['E001'] }
  const link2 = { from: '请求积压', to: '延迟', mechanism: '等待增加', evidence: ['E002'] }
  const chain = link => ({ ...decision(['E001', 'E002']), causal_chains: [
    { hypothesis_id: 'H001', scope: '队列 A', alternative: '核对时钟', links: [link1, link] }] })
  await assert.rejects(review(s, chain({ ...link2, evidence: ['E999'] })), /过期证据/)
  await assert.rejects(review(s, chain({ ...link2, from: '其他' })), /断开/)
  await assert.rejects(review(s, chain({ ...link2, to: link1.from })), /成环/)
  await assert.rejects(review(s, { ...chain(link2), root_causes: [cause] }), /缺口/)
  const result = await review(s, chain(link2))
  assert.equal(result.causal_chains[0].status, 'candidate')
  assert.match(result.review_queue[0].question, /两个不同专项/)
  assert.deepEqual(result.causal_chains[0].skills, [spec.skill])
})

test('更换输入归档旧假设，编号不复用，拒绝旧证据', async () => {
  const done = await review(await first(proof(1)), { ...conclusion, ...decision(['E001']) })
  const changed = await step(done, 'analyze', { message: '换数据', replace_inputs: true, hypotheses: [hypothesis] })
  assert.deepEqual(changed.hypotheses.map(h => h.id), ['H002'])
  await assert.rejects(plan(changed, recheck), /过期假设/)
  await assert.rejects(review(await plan(changed), conclusion), /过期证据/)
})

test('历史检索默认关闭，排除 L1 与本案，匹配限定修订，拒绝未命中引用', async () => {
  const s = await first(proof(1))
  const causeNotes = { profile: { symptom: '队列延迟上升', scope: '节点 1 E001 /private/log' },
    causes: [{ id: 'R001', severity: 'P1', reason: '有影响', causal_links: ['等待'] }],
    retrospective: [{ kind: '工具', issue: '时钟', correction: '对齐', prevention: '核对' }],
    golden_path: [{ check: '核对时钟', next: '检查队列', evidence: ['E001'] }] }
  const done = await review(s, { ...conclusion, ...decision(['E001']), root_causes: [
    { ...cause, impact: '业务延迟', verification: '复测', fix: '检查队列', risk: '负载' }], case_notes: causeNotes })
  assert.deepEqual((await start()).history_matches, [])
  assert.deepEqual((await start({ use_history: true, message: '温度过高' })).history_matches, [])
  const current = await start({ use_history: true })
  assert.deepEqual(current.history_matches.map(m => m.case_id), [done.case_id])
  assert.doesNotMatch(JSON.stringify(current.history_matches), /E001|private|input.log|观察 1/)
  assert.deepEqual(current.evidence, [])
  await assert.rejects(plan(current, { ...spec, history_case_id: 'fake' }), /history_matches/)
  const t = await claim(await plan(current, { ...spec, history_case_id: done.case_id, delegate: true }))
  assert.equal(t.history_usage[0].revision, done.revision)
  assert.ok(!JSON.stringify(t.claimed.job.assignment).includes(done.case_id))
  const self = await step(done, 'analyze', { message: '继续', use_history: true })
  assert.deepEqual(self.history_matches, [])
})

test('历史检索按症状和成熟度排序，排除资料不全的 CASE，最多三条', async () => {
  const { matchHistory } = await import('../core/history.js')
  const current = { id: 'current', problem: '指令队列阻塞', turns: [{ text: '设备卡顿' }], data: { kinds: ['device-log'] } }
  function snapshot(id, verified) {
    return { ...current, id, status: 'concluded', revision: 5, tasks: [], missing: { items: [] },
      conclusion: { rootCauses: [{ title: '资源竞争', confidence: 'confirmed', evidenceIds: ['E001'],
        impact: '延迟增加', verification: '同负载复测', fix: '降低并发', risk: '吞吐降低' }], contradictions: [] },
      evidence: { items: ['E001','E002'].map(id => ({ id, origin: 'file', source: {} })) },
      caseNotes: { profile: { symptom: current.problem, scope: '单机' },
        causes: [{ id: 'R001', severity: 'P1', reason: '延迟', causal_links: ['积压'],
          result: verified ? { status: '有效', action: '降低并发', conditions: '固定输入',
            before: '80ms', after: '40ms', evidence: ['E002'] } : undefined }],
        golden_path: [{ check: '检查阻塞', next: '观察负载', evidence: ['E001'] }],
        retrospective: [{ kind: '范围', issue: '多卡', correction: '单卡', prevention: '区分' }] } }
  }
  const incomplete = snapshot('L1', true)
  delete incomplete.caseNotes.retrospective
  const rows = [incomplete, snapshot('current',true), ...['A','B','C'].map(id => snapshot(id,false)), snapshot('D',true)]
  const results = matchHistory(current, rows)
  assert.deepEqual(results.map(x => x.case_id), ['D','A','B'])
  assert.deepEqual(results.map(x => x.maturity), ['L3','L2','L2'])
})

test('双专项两轮合成诊断经真实协议导出六份文件，复核和引用一致', () => {
  const out = JSON.parse(execFileSync(process.execPath, [path.join(root, 'scripts', 'demo-expert.js')],
    { encoding: 'utf8', env: { ...process.env, TMPDIR: base, TMP: base, TEMP: base } }))
  assert.equal(out.status, 'concluded')
  assert.equal(out.chain, 'supported')
  for (const files of [out.report, out.knowledge]) {
    for (const type of ['html', 'md']) {
      const text = fs.readFileSync(files[type], 'utf8')
      for (const heading of ['假设与裁决', '针对性复核', '跨专项因果链', '历史 CASE 参考']) assert.ok(text.includes(heading))
    }
    const { reasoning } = JSON.parse(fs.readFileSync(files.json))
    assert.deepEqual(reasoning.rechecks[0].evidence, ['E004'])
    assert.equal(reasoning.history_usage.length, 1)
    assert.equal(reasoning.causal_chains[0].skills.length, 2)
    assert.equal(reasoning.review_queue.length, 0)
  }
})

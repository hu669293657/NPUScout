import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

// Replay synthetic observations through the actual protocol, without opening the user's store.
const base = fs.mkdtempSync(path.join(os.tmpdir(), 'npuscout-expert-'))
process.env.INSIGHT_HOME = path.join(base, 'db')
process.env.INSIGHT_INPUT_ROOTS = base
const { invoke } = await import('../core/protocol.js')
let state
async function step(op, args) {
  const identity = op === 'analyze' ? {} : { case_id: state.case_id, revision: state.revision }
  state = await invoke('insight_' + op, { ...identity, ...args })
}
const symptom = '训练迭代变慢，设备出现降频'
const title = '节点 A 的温控降频拖慢关键计算'
const notes = {
  profile: { symptom, scope: '合成数据 · 单节点训练' },
  causes: [{ id: 'R001', severity: 'P1', reason: '影响同步前的关键计算',
    causal_links: ['芯片触发温控', '核心频率下降', '迭代耗时增加'] }],
  retrospective: [{ kind: '范围', issue: '汇总数据可能混入其他节点',
    correction: '按节点编号对齐事件', prevention: '同时核对节点、迭代和时钟' }],
  golden_path: [{ check: '定位温控事件与降频记录', next: '核对同一节点的计算耗时', evidence: ['E001'] }],
}
const root = { title, confidence: 'confirmed', evidence: ['E001'], impact: '迭代变慢',
  fix: '请运维检查散热状态', risk: '维护可能中断作业', verification: '同负载比较温度、频率与迭代耗时' }
const task = { skill: 'ibmc-analyzer', objective: '核对设备温控记录', reason: '对齐硬件事件和计算阶段' }
const data = ['A 10:00:01 thermal_limit=on clock=800MHz (nominal=1600MHz)',
  '10:00:02 thermal_limit=off clock=1600MHz sample=42',
  'A 10:00:02 step=8 compute=160ms (baseline=80ms) clock=800MHz wait=0ms',
  'B 10:00:02 sample=42 device=B0; A 10:00:02 thermal_limit=on device=A0']
async function observe(file, indexes) {
  await step('claim', { owner: 'synthetic-demo', task_id: state.ready[0].task_id })
  await step('submit', { task_id: state.claimed.task_id, lease_id: state.claimed.lease_id,
    status: 'completed', findings: ['合成样例 · 按行回验预设观察'], evidence: indexes.map(i => ({
      origin: 'file', file, location: String(i + 1), summary: data[i], excerpt: data[i],
      ...(state.hypotheses.length ? { [i === 1 ? 'refutes' : 'supports']: ['H001'] } : {}),
    })) })
}
const past = path.join(base, 'past.log'), current = path.join(base, 'current.log')
fs.writeFileSync(past, data[0] + '\n' + data[2])
fs.writeFileSync(current, data.join('\n'))
await step('analyze', { message: '合成旧案 · ' + symptom, data_paths: [past] })
await step('plan', { tasks: [task] })
await step('claim', { owner: 'synthetic-demo', task_id: state.ready[0].task_id })
await step('submit', { task_id: state.claimed.task_id, lease_id: state.claimed.lease_id, status: 'completed',
  findings: ['合成旧案'], evidence: [0, 2].map((i, n) =>
    ({ origin: 'file', file: past, location: String(n + 1), summary: data[i], excerpt: data[i] })) })
await step('review', { action: 'conclude', summary: '合成旧案', case_notes: notes,
  root_causes: [{ ...root, evidence: ['E001', 'E002'] }] })

await step('analyze', { message: '合成演示 · ' + symptom, data_paths: [current], use_history: true,
  hypotheses: [{ text: title, needs: '温控事件和慢迭代是否在同一节点、同一时间窗？' }] })
await step('plan', { tasks: [
  { ...task, hypothesis_id: 'H001', history_case_id: state.history_matches[0].case_id,
    reason: '旧案同样出现降频，本案涉及两台设备，需要单独核对节点' },
  { skill: 'issue-analyzer', hypothesis_id: 'H001', objective: '对照迭代计算耗时', reason: '区分计算与等待' },
] })
await observe(current, [0, 1])
await observe(current, [2])
await step('review', { action: 'dispatch', summary: '两条温控记录相互矛盾，复核样本 42 的节点归属。' })
await step('plan', { tasks: [{ ...task, hypothesis_id: 'H001', recheck: '样本 42 是否来自 A 节点？' }] })
await observe(current, [3])
await step('review', {
  action: 'conclude', summary: '合成演示 · 节点 A 在第 8 步触发温控，频率减半，计算耗时从 80 ms 增至 160 ms。样本 42 来自 B 节点。尚未验证处理效果。',
  hypothesis_decisions: [{ id: 'H001', status: 'confirmed', evidence: ['E001', 'E002', 'E003', 'E004'],
    reason: 'E004 将 E002 定位至节点 B。节点 A 的 E001 与 E003 时间和频率吻合。' }],
  causal_chains: [{ hypothesis_id: 'H001', scope: '节点 A · 10:00:01 至 10:00:02 · 第 8 步',
    alternative: '同步等待未增加，E003 中等待为零。另一个节点的正常频率不能排除 A 的温控。',
    links: [
      { from: '触发温控', to: '核心降频', mechanism: '温控限制频率上限，1600 MHz 降至 800 MHz', evidence: ['E001', 'E004'] },
      { from: '核心降频', to: '关键计算变慢', mechanism: '同负载下频率减半，计算耗时翻倍', evidence: ['E003'] },
    ] }],
  root_causes: [{ ...root, hypothesis_id: 'H001', evidence: ['E001', 'E003', 'E004'] }], case_notes: notes,
})
console.log(JSON.stringify({ status: state.status, report: state.report_files, knowledge: state.case_files,
  chain: state.causal_chains[0].status, recheck: state.rechecks[0].status, history: state.history_usage.length }))

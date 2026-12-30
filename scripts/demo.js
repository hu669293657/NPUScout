import path from 'node:path'
import fs from 'node:fs'
import { execFileSync } from 'node:child_process'
import assert from 'node:assert/strict'
import { root } from '../core/local.js'

process.on('uncaughtException', e => {
  console.error(e.stderr?.toString().trim() || e.message)
  console.error('演示失败。请检查 Python 和输入授权，示例目录须在允许范围内。')
  process.exitCode = 1
})
const call = (op, data) =>
  JSON.parse(
    execFileSync(process.execPath, [path.join(root, 'bin', 'insight.js'), op, '-'], {
      input: JSON.stringify(data),
      encoding: 'utf8',
      windowsHide: true,
    }),
  )
const logs = path.join(root, 'examples', 'plog')
let state = call('analyze', {
  message: '演示 · 训练中断，排查 HCCL 超时。输入是两行合成日志。',
  data_paths: [logs],
})
function step(op, data) {
  const { case_id, revision } = state
  state = call(op, { case_id, revision, ...data })
}
step('plan', { tasks: [{ skill: 'issue-analyzer', objective: '定位超时记录', reason: '用户提供了 plog' }] })
step('claim', { task_id: state.ready[0].task_id, owner: 'local-demo' })
const t = state.claimed.job,
  dest = path.join(t.output_dir, 'hits.json')
assert(state.python, '演示需要 Python 3，请设置 INSIGHT_PYTHON')
execFileSync(
  state.python.exe,
  [
    '-B',
    '-X',
    'utf8',
    path.join(path.dirname(t.skill_file), 'scripts', 'log_analyzer.py'),
    'extract',
    '--dir',
    logs,
    '--out',
    dest,
  ],
  { windowsHide: true },
)
const hits = JSON.parse(fs.readFileSync(dest, 'utf8')).hits
assert.equal(hits.length, 1)
const hit = hits[0]
assert(hit.patterns.includes('timeout'))
step('submit', {
  lease_id: state.claimed.lease_id,
  task_id: t.task_id,
  status: 'completed',
  findings: ['发现一条 HCCL 超时日志。'],
  output_files: [dest],
  evidence: [
    {
      origin: 'file',
      summary: 'rank 3 报告 HCCL 超时',
      file: path.resolve(logs, hit.file),
      location: String(hit.line),
      excerpt: hit.text,
    },
  ],
})
assert.equal(state.evidence[0].origin, 'file')
step('review', {
  action: 'ask_user',
  summary:
    '合成样本中 rank 3 在 10:00:03 记录了 HCCL 超时。两行日志只能确认症状，无法区分链路故障与其他进程先退出。',
  confirmed: [{ title: 'rank 3 出现 HCCL 超时记录', evidence: ['E001'] }],
  missing_data: [
    {
      name: '同一时间窗的其他 rank 日志',
      priority: 'P0',
      reason: '核对最早异常及通信对端状态。',
      how_to_collect: '请提供 10:00:03 前后各一分钟各 rank 的 plog 和设备日志。',
    },
  ],
  recommendations: ['对齐主机时钟，检查首个错误所在的 rank。'],
  verification: ['比对通信对端是否在超时前已异常退出。'],
})
assert.equal(state.status, 'waiting_for_data')
console.log(
  JSON.stringify(
    {
      case_id: state.case_id,
      status: state.status,
      evidence: state.evidence,
      report_files: state.report_files,
    },
    null,
    2,
  ),
)

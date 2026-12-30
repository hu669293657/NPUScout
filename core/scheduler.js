import { randomUUID } from 'node:crypto'
import fs from 'node:fs'
import { check, location } from './local.js'
import { cancelBlocked, pickRunnable, taskKey } from './planner.js'

const iso = ms => new Date(ms).toISOString()
const range = (n, min, max, name) => {
  check(Number.isInteger(n) && n >= min && n <= max, name + ' 须在 ' + min + ' 到 ' + max + ' 之间')
  return n
}

export function scheduleOptions(a) {
  const limit = range(a.max_parallel ?? 3, 1, 3, 'max_parallel')
  return { limit, heavyLimit: range(a.heavy_limit ?? 1, 1, limit, 'heavy_limit') }
}

// References are scoped to one plan. Resolve them before sorting by fit and reusing tasks.
export function prepareSpecs(tasks, inputs, skills) {
  const refs = new Set(), keys = new Set(), names = new Map()
  const specs = tasks.map((t, index) => {
    const name = t.skill
    check(t.objective?.trim() && t.reason?.trim(), '请提供每项任务的目标和选择理由')
    check(skills.has(name) || name === 'generic', '未知 Skill ' + name)
    if (name === 'generic') check(tasks.length === 1 && !t.depends_on?.length, '通用任务需单独调度')
    const ref = t.ref ?? (tasks.filter(x => x.skill === name).length > 1 ? name + '-' + (index + 1) : name)
    check(/^[\p{L}\p{N}_.-]{1,64}$/u.test(ref) && !refs.has(ref), '无效或重复的任务 ref ' + ref)
    check(!tasks.some(x => x.skill === ref && x !== t), '任务 ref 与 Skill 名冲突 ' + ref)
    refs.add(ref)
    names.set(name, names.has(name) ? null : ref)
    const paths = t.input_paths?.length ? t.input_paths : inputs.map(i => i.path)
    check(new Set(paths).size === paths.length, '同一任务不能重复登记输入')
    for (const p of paths) check(inputs.some(i => i.path === p), '请选择已登记的输入路径')
    const key = taskKey({ skill: name, objective: t.objective, inputPaths: paths })
    check(!keys.has(key), '重复任务，请区分输入或分析目标')
    keys.add(key)
    range(t.timeout_seconds ?? 1800, 1, 86400, 'timeout_seconds')
    range(t.max_retries ?? 1, 0, 3, 'max_retries')
    return { ...t, name, ref, agent_name: name }
  })
  for (const t of specs) {
    t.depends_on = (t.depends_on || []).map(d => {
      const ref = refs.has(d) ? d : names.get(d)
      check(ref && t.ref !== ref, '依赖须指向本轮其他任务，重复 Skill 须使用明确的 ref：' + d)
      return ref
    })
  }
  return specs
}

export function ready(c) {
  const runningTasks = c.tasks.filter(t => t.status === 'running')
  return pickRunnable(c.tasks, {
    ...(c.schedule ?? scheduleOptions({})), runningTasks, running: runningTasks.length,
    heavyRunning: runningTasks.filter(t => t.heavy).length,
  })
}

export function settle(c) {
  cancelBlocked(c.tasks)
  const busy = c.tasks.some(t => t.status === 'running')
  c.status = busy || ready(c).length ? 'analyzing' : 'reviewing'
  check(c.status !== 'reviewing' || !c.tasks.some(t => t.status === 'pending'), '依赖未满足，请重新规划')
}

export function claim(c, t, owner) {
  check(owner?.trim() && owner.length <= 128, '请提供有效的领取者 owner')
  const now = Date.now()
  t.attempts++
  t.status = 'running'
  t.startedAt = iso(now)
  t.endedAt = t.durationMs = t.error = t.childId = null
  t.lease = { id: randomUUID(), owner: owner.trim(), expiresAt: iso(now + t.timeoutMs) }
  t.outputDir = location(c.id, 'tasks', t.id + '-a' + t.attempts + '-' + randomUUID())
  fs.mkdirSync(t.outputDir, { recursive: true })
}

export function ownedTask(c, a) {
  const t = c.tasks.find(x => x.id === a.task_id)
  check(c.status === 'analyzing' && t?.status === 'running' && t.lease?.id === a.lease_id &&
    Date.parse(t.lease.expiresAt) > Date.now(), '任务未领取、租约无效或已过期，请刷新 insight_status')
  return t
}

export function bindChild(c, t, id) {
  check(t.delegate && id?.trim() && id.length <= 200, '请提供有效的子 Agent ID')
  id = id.trim()
  check(!t.childId || t.childId === id, '不能更换运行中的子 Agent')
  check(!c.tasks.some(other => (other !== t && other.childId === id) ||
    other.history?.some(h => h.agent_id === id)), '每次执行须创建独立子 Agent，不能复用 Agent ID')
  t.childId = id
}

export function heartbeat(c, a) {
  const t = ownedTask(c, a)
  if (a.agent_id !== undefined) bindChild(c, t, a.agent_id)
  t.lease.expiresAt = iso(Date.now() + t.timeoutMs)
}

export function finish(t, status, now = Date.now()) {
  t.status = status
  t.endedAt = iso(now)
  t.durationMs = Math.max(0, now - Date.parse(t.startedAt))
  t.history ??= []
  t.history.push({
    attempt: t.attempts, owner: t.lease.owner, agent_id: t.childId, status,
    started_at: t.startedAt, ended_at: t.endedAt, duration_ms: t.durationMs, output_dir: t.outputDir,
  })
  delete t.lease
}

// Reaped on access. No server process needs to survive between CLI calls.
export function expire(c, now = Date.now()) {
  if (c.status !== 'analyzing') return false
  let changed = false
  for (const t of c.tasks) {
    if (t.status !== 'running' || !t.lease || Date.parse(t.lease.expiresAt) > now) continue
    finish(t, 'timeout', Date.parse(t.lease.expiresAt))
    const retry = t.attempts < t.maxAttempts
    t.error = retry ? '超时，等待重新领取' : '超时且已达到尝试上限'
    c.notices.push(t.id + ' 第 ' + t.attempts + ' 次执行' + t.error)
    if (retry) {
      t.status = 'pending'
      t.startedAt = t.endedAt = t.durationMs = t.childId = t.outputDir = null
    }
    changed = true
  }
  if (changed) settle(c)
  return changed
}

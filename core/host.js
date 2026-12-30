// Native agents run concurrently. Only the main host can renew leases and commit results.
import { randomUUID } from 'node:crypto'
import { invoke } from './protocol.js'
import { check } from './local.js'
import { redact } from './util.js'

function preflight(job, host) {
  if (job.execution_mode === 'subagent') {
    check(typeof host.assess === 'function', '需要主专家复核函数')
    if (host.spawnAgent) return
    check(host.fallbackReason?.trim(), '宿主无法委派，需明确回退原因后才能串行执行')
  }
  check(typeof host.executeLocal === 'function', '宿主未提供获准的本地执行器')
}

// Only accept result fields, never case identity, execution metadata or control actions.
function payloadFor(job, result) {
  check(result?.task_id === job.task_id, '专项返回的 task_id 不匹配')
  const fields = ['task_id', 'status', 'findings', 'limitations', 'evidence', 'missing_data',
    'output_files', 'hypotheses', 'recommended_next_skills']
  return Object.fromEntries(fields.filter(k => result[k] !== undefined).map(k => [k, result[k]]))
}

async function runAttempt(claimed, host, write, current) {
  const { job, task_id, lease_id } = claimed
  const auth = { task_id, lease_id }
  const controller = new AbortController()
  const { signal } = controller
  let timer, expire, child
  const timeout = new Promise(resolve => { expire = resolve })
  function arm(until) {
    clearTimeout(timer)
    timer = setTimeout(() => {
      controller.abort()
      expire()
    }, Math.max(0, Date.parse(until) - Date.now()) + 5)
  }
  async function renew(agent_id) {
    signal.throwIfAborted()
    const response = await write('heartbeat', agent_id ? { ...auth, agent_id } : auth)
    signal.throwIfAborted()
    arm(response.running.find(t => t.task_id === task_id).expires_at)
  }
  // The adapter can signal progress. A silent or hung worker must not be renewed forever.
  const controls = { signal, heartbeat: () => renew() }
  async function work() {
    let result, execution
    if (job.assignment && host.spawnAgent) {
      child = await host.spawnAgent(structuredClone(job.assignment), controls)
      const id = child?.id?.trim()
      check(id && typeof child.wait === 'function', '宿主必须返回新建子 Agent 的 id 和 wait()')
      if (signal.aborted) return child.cancel?.()
      await renew(id)
      execution = { mode: 'subagent', agent_id: id }
      try {
        result = await child.wait(controls)
      } catch (err) {
        result = { task_id, status: 'failed', limitations: [redact(String(err?.message || err))] }
      }
    } else {
      if (job.assignment) execution = { mode: 'host_fallback', fallback_reason: host.fallbackReason }
      result = await host.executeLocal(structuredClone(job.assignment ?? { ...job, python: current().python }), controls)
    }
    signal.throwIfAborted()
    const payload = payloadFor(job, result)
    if (execution) {
      const assessment = await host.assess(job, payload, current())
      check(payload.task_id === task_id, '主专家复核时不能更换任务编号')
      payload.execution = { ...execution, assessment }
    }
    signal.throwIfAborted()
    await write('submit', { ...payload, ...auth })
    return true
  }
  arm(claimed.expires_at)
  try {
    const done = await Promise.race([work(), timeout])
    if (!done) {
      if (child?.cancel) Promise.resolve().then(() => child.cancel()).catch(() => {})
      await write('status')
    }
  } finally {
    clearTimeout(timer)
    controller.abort()
  }
}

export async function runDiagnosis(initial, host) {
  let state = initial, queue = Promise.resolve()
  const owner = host.owner ?? randomUUID()
  const call = host.invoke ?? invoke
  const case_id = state.case_id
  const refresh = async () => { state = await call('insight_status', { case_id }) }

  function write(op, args = {}) {
    const action = queue.then(async () => {
      if (op === 'status') return refresh()
      for (let i = 0; ; i++) {
        if (op === 'claim' && !state.ready?.some(t => t.task_id === args.task_id)) return null
        try {
          const response = await call('insight_' + op, { ...args, case_id, revision: state.revision })
          const { claimed, ...snapshot } = response
          state = snapshot
          return claimed ?? state
        } catch (err) {
          // Retry only a definite revision conflict, never an ambiguous transport error.
          if (i >= 5 || !['claim','submit','heartbeat'].includes(op) ||
              !(err.code === 'REVISION_CONFLICT' || /revision/.test(err.message))) throw err
          await refresh()
        }
      }
    })
    queue = action.catch(() => {})
    return action
  }

  const active = new Map()
  let failure
  try {
    while (['planning','analyzing','reviewing'].includes(state.status) || active.size) {
      if (failure) throw failure
      if (state.status === 'analyzing') {
        check(state.ready, state.next)
        // Refill a free slot as soon as a prerequisite finishes, not after the slowest sibling.
        const job = state.ready.find(j => !active.has(j.task_id) &&
          (!active.size || (host.spawnAgent && j.execution_mode === 'subagent')))
        if (job) {
          preflight(job, host)
          const claim = await write('claim', { task_id: job.task_id, owner })
          if (!claim) {
            if (!active.size && state.status !== 'analyzing') return state
            continue
          }
          const execution = runAttempt(claim, host, write, () => state)
          if (!claim.job.assignment || !host.spawnAgent) await execution
          else active.set(job.task_id, execution.catch(err => { failure ??= err })
            .finally(() => active.delete(job.task_id)))
          continue
        }
        if (!active.size) return state // Other owners hold all running leases.
      }
      if (active.size) await Promise.race(active.values())
      else if (state.status === 'planning') await write('plan', await host.plan(state))
      else if (state.status === 'reviewing') await write('review', await host.review(state))
    }
  } finally {
    await Promise.all(active.values())
  }
  if (failure) throw failure
  return state
}

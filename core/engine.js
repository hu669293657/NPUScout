import fs from 'node:fs'
import path from 'node:path'
import { randomUUID } from 'node:crypto'
import { catalog, home, version, location, inputPath, id, python, openStore, check } from './local.js'
import { DataInspector } from './inspector.js'
import { normalizeRoute, buildTasks } from './planner.js'
import { scheduleOptions, prepareSpecs, ready, settle, claim, heartbeat, ownedTask, finish, expire } from './scheduler.js'
import { EvidenceManager } from './evidence.js'
import { propose, focusTask, linkEvidence, refresh, adjudicate, reasoning } from './reasoning.js'
import { matchHistory } from './history.js'
import { MissingDataManager } from './missing.js'
import { normalizeReview } from './review.js'
import { normalizeSubagentResult } from './schema.js'
import { verify } from './verify.js'
import { expert, needsChild, describeTask, checkExecution } from './dispatch.js'
import { buildCase, writeCase } from './case.js'
import { nowIso, redact, redactDeep } from './util.js'
import { buildReportModel, lintConclusions, renderHtml, renderMarkdown, renderJson } from './report.js'

const guidance = {
  planning:
    '主专家检查 hypotheses、review_queue 与获准的 history_matches。用 insight_plan 选择专项，针对性复核传 hypothesis_id 和 recheck。Prof 每个新任务独立委派。无数据时 tasks=[] 后复核追问。',
  analyzing:
    'ready 仅供领取。用 insight_claim 传 task_id、owner 和最新 revision。成功后保管 claimed.lease_id，只派发 claimed.job，每个 subagent 新建独立子会话，只传 assignment。长任务用 insight_heartbeat 续期，可附 agent_id。主专家核对后按最新 revision 逐项 insight_submit，携带 lease_id 及委派复核 execution。无 ready 时等待在途结果，刷新 status 回收超时任务。不得重复派发、递归委派或修改原始输入。',
  reviewing:
    '主专家检查 review_queue，核对当前证据与反例。用 insight_review 提交 hypothesis_decisions、跨专项 causal_chains 和关联根因，证据不足用 dispatch 复核或追问。历史 CASE 只辅助选取排查方向。',
  waiting_for_data:
    '只向用户询问 questions 中的缺失项。收到回复后用 insight_analyze 携带 case_id、revision、原话和新路径续诊，必要时用 resolutions 标明无法提供或已补齐。',
  paused: '说明暂停原因和局限。如用户补充新线索，调用 insight_analyze 继续。',
  concluded: '转述结论与证据编号、局限、建议、验证方法及报告路径。',
}
const inspector = new DataInspector()
const summary = (skills) => Array.from(skills.values(), ({ name, description }) => ({ name, description }))
function stale(c, skills) {
  return c.tasks.filter(
    (t) =>
      !t.historical &&
      t.status !== 'cancelled' &&
      (t.engineVersion !== version || (t.skill && skills.get(t.skill)?.digest !== t.skillDigest)),
  )
}
function result(c, skills, ev, missing) {
  const needsRefresh = stale(c, skills).length > 0 && ['analyzing', 'reviewing', 'planning'].includes(c.status)
  const active = c.status === 'analyzing' && !needsRefresh
  const interpreter = active ? python() : undefined
  return {
    case_id: c.id,
    revision: c.revision,
    status: c.status,
    next: needsRefresh ? '分析版本已变化，使用 insight_analyze 带编号和版本重新规划。' : guidance[c.status],
    problem: c.problem,
    turns: c.turns.slice(-6),
    input_paths: c.inputs.map((i) => i.path),
    inputs: c.data.text,
    skills: c.status === 'planning' ? summary(skills) : undefined,
    expert_instructions: ['planning', 'reviewing'].includes(c.status) ? expert : undefined,
    schedule: c.schedule,
    ready: active ? ready(c).map(t => ({
      task_id: t.id, ref: t.ref, skill: t.skill, objective: t.objective, input_paths: t.inputPaths,
      heavy: t.heavy, execution_mode: t.delegate ? 'subagent' : 'host',
    })) : undefined,
    running: c.tasks.filter(t => t.status === 'running').map(t => ({
      task_id: t.id, ref: t.ref, owner: t.lease.owner, agent_id: t.childId,
      attempt: t.attempts, started_at: t.startedAt, expires_at: t.lease.expiresAt,
    })),
    python: interpreter,
    tasks: c.tasks.map((t) => ({
      id: t.id,
      ref: t.ref,
      round: t.round,
      depends_on: t.dependsOn,
      attempts: t.attempts,
      max_attempts: t.maxAttempts,
      timeout_seconds: t.timeoutMs / 1000,
      history: t.history,
      error: t.error,
      skill: t.skill,
      objective: t.objective,
      focus: t.focus,
      history_reference: t.reference,
      status: t.status,
      historical: t.historical,
      execution: t.execution,
      hypotheses: t.result?.hypotheses,
      recommended_next_skills: t.result?.recommended_next_skills,
      findings: t.result?.findings,
      limitations: t.result?.limitations,
      output_files: t.result?.output_files,
    })),
    evidence: ev.list(),
    ...reasoning(c),
    conflicts: ev.conflicts(),
    missing: missing.list(),
    questions: c.status === 'waiting_for_data' ? missing.top(3) : undefined,
    notices: c.notices,
    conclusion: c.conclusion,
    report_files: c.reports.at(-1),
    case_files: c.caseFiles,
    round: c.rounds.length,
  }
}

async function inspect(paths) {
  const data = await inspector.inspect(paths.map(inputPath))
  for (const item of data.items) check(item.exists && item.digest, '数据不可读 ' + item.path)
  return data
}
async function unchanged(c, paths) {
  const current = await inspect(paths)
  for (const row of current.items)
    check(
      c.data.items.some((x) => x.path === row.path && x.digest === row.digest),
      '输入已变化，请用 insight_analyze 重新检查并规划：' + row.path,
    )
}
function seed(message) {
  return {
    id: id(),
    revision: 0,
    status: 'planning',
    createdAt: nowIso(),
    title: message.slice(0, 80),
    problem: message,
    goal: message,
    turns: [],
    inputs: [],
    userFacts: [],
    rounds: [],
    tasks: [],
    reports: [],
    evidence: { items: [], nextSeq: 1 },
    missing: { items: [] },
    notices: [],
    sessions: [],
    stalled: 0,
    cycle: 0,
  }
}
function resolveMissing(missing, resolutions = []) {
  for (const r of resolutions) {
    const item = missing.list().find((x) => x.id === r.id)
    check(item && ['provided', 'unavailable', 'skipped', 'superseded'].includes(r.status), '缺失项或状态不正确')
    check(r.note?.trim(), '请记录缺失项处理依据')
    missing.resolve(item.name, r.status, r.note)
  }
}
function closeRound(c, outcome) {
  const last = c.rounds.at(-1)
  if (last && !last.endedAt) Object.assign(last, { endedAt: nowIso(), outcome })
}

async function analyze(c, a, missing, skills) {
  check(a.message?.trim(), '需要用户原话')
  check(a.cancel_running || !c.tasks.some(t => t.status === 'running'), '仍有运行中任务，明确终止本轮请传 cancel_running=true')
  const paths = [
    ...new Set([
      ...(a.replace_inputs ? [] : c.inputs.map((x) => x.path)),
      ...(a.data_paths || []).map(inputPath),
    ]),
  ]
  const prev = c.data
  c.data = await inspect(paths)
  const changed = (prev?.items || []).filter(
    (old) => !c.data.items.some((x) => x.path === old.path && x.digest === old.digest),
  )
  if (changed.length || stale(c, skills).length) {
    for (const h of c.hypothesisLedger || []) h.historical = true
    c.causalChains = []
    c.notices.push('数据或分析版本有变化，旧证据仅作历史记录，请重新取证。')
    for (const e of c.evidence.items) {
      if (!e.historical) e.summary = '[历史证据] ' + e.summary
      e.historical = true
      e.origin = 'agent_inference'
      e.digest = 'old-' + e.id
      e.supports = []
      e.refutes = []
    }
    for (const t of c.tasks) {
      t.key = null
      t.historical = true
    }
  }
  resolveMissing(missing, a.resolutions)
  for (const t of c.tasks)
    if (t.status === 'running') finish(t, 'cancelled')
    else if (t.status === 'pending') {
      t.status = 'cancelled'
      t.endedAt = nowIso()
    }
  closeRound(c, '用户补充信息')
  if (c.data.items.some((x) => x.truncated))
    c.notices.push('输入清单已截断，请缩小分析范围，未扫描的文件可能影响判断。')
  c.inputs = c.data.items.map(({ path, digest, kind }) => ({ path, digest, kind }))
  c.turns.push({ text: a.message, at: nowIso() })
  propose(c, a.hypotheses)
  c.userFacts.push(c.turns.at(-1))
  c.status = 'planning'
  delete c.schedule
  c.concludedAt = null
  c.cycle = 0
  c.stalled = 0
  c.conclusion = null
  delete c.caseFiles
  delete c.caseNotes
}

async function plan(c, a, skills) {
  check(c.status === 'planning', '当前阶段不接受计划')
  check(Array.isArray(a.tasks) && a.tasks.length <= 7, 'tasks 必须为 0~7 个任务')
  await unchanged(
    c,
    c.inputs.map((x) => x.path),
  )
  c.schedule = scheduleOptions(a)
  propose(c, a.hypotheses)
  const selected = prepareSpecs(a.tasks, c.inputs, skills)
  const generic = selected[0]?.name === 'generic'
  const route = normalizeRoute({
    selected_skills: generic ? [] : selected,
    intent: a.intent || a.tasks[0]?.objective || c.problem,
    next_action: generic ? 'generic_analysis' : 'dispatch',
  })
  if (generic) route.genericInputs = selected[0].input_paths
  const n = c.rounds.length + 1
  const built = buildTasks({
    route,
    plan: { tasks: c.tasks },
    registry: skills,
    dataResult: c.data,
    caseInputs: c.inputs,
    round: n,
    config: { version, maxSkillsPerRound: 7, taskTimeoutMs: 0 },
    freshRefs: selected.filter(s => s.hypothesis_id !== undefined || s.recheck !== undefined ||
      s.history_case_id !== undefined).map(s => generic ? undefined : s.ref),
    rerunTaskIds: a.rerun || c.data.items.some((x) => x.truncated) ? c.tasks.map((t) => t.id) : [],
  })
  check(!built.notes.length, built.notes.join('；'))
  for (const t of built.tasks) {
    const spec = generic ? selected[0] : selected.find(s => s.ref === t.ref)
    t.ref = spec.ref
    t.timeoutMs = (spec.timeout_seconds ?? 1800) * 1000
    t.maxAttempts = 1 + (spec.max_retries ?? 1)
    t.skillDigest = skills.get(t.skill)?.digest
    t.engineVersion = version
    t.delegate = needsChild(t, c.data, !!spec.delegate)
    focusTask(c, t, spec)
  }
  c.tasks.push(...built.tasks)
  c.rounds.push({
    n,
    schedule: c.schedule,
    route,
    startedAt: nowIso(),
    reused: built.reused,
    initialEvidence: c.evidence.items.length,
  })
  c.cycle++
  if (built.reused.length)
    c.notices.push('沿用相同版本与输入的已完成任务 ' + built.reused.map((x) => x.id).join(', '))
  settle(c)
}

async function submit(c, a, skills, ev, missing) {
  const task = ownedTask(c, a)
  check(
    task.engineVersion === version && (!task.skill || skills.get(task.skill)?.digest === task.skillDigest),
    '版本已变化，请用 insight_analyze 重新规划',
  )
  await unchanged(c, task.inputPaths)
  check(['completed', 'partial', 'failed', 'waiting_for_data'].includes(a.status), '任务状态无效')
  check(a.findings?.length || a.limitations?.length || a.missing_data?.length, '请提交发现、缺失项或限制')
  checkExecution(c, task, a)
  const r = normalizeSubagentResult(a, { task, childId: task.childId })
  propose(c, r.hypotheses, task.id)
  for (const m of r.missing_data) missing.request({ ...m, requestedBy: [task.id] })
  for (const [i, e] of r.evidence.entries()) {
    e.source.taskId = task.id
    e.source.skill = task.skill
    if (task.childId) e.source.agentId = task.childId
    const checked = r.status === 'failed' && ['file', 'tool'].includes(e.origin)
      ? { ...e, origin: 'agent_inference', confidence: 'low', summary: e.summary + '（任务失败，需独立复核）' }
      : verify(e, task)
    linkEvidence(c, checked, task)
    r.evidence[i] = checked
    const added = ev.add(checked)
    check(!added.entry.supports.some(id => added.entry.refutes.includes(id)), '重复证据不能反向标注')
    if (e.origin !== checked.origin) c.notices.push(added.id + ' ' + checked.summary)
  }
  refresh(c)
  ownedTask(c, a)
  finish(task, r.status)
  r.duration_ms = task.durationMs
  task.result = r
  settle(c)
}

function publish(c) {
  const knowledge = buildCase(c, c.caseNotes, c.revision + 1)
  const n = c.reports.length + 1
  const dir = location(c.id, 'reports', 'v' + n + '-' + randomUUID().slice(0, 8))
  const model = buildReportModel({
    kase: c,
    plan: { tasks: c.tasks },
    evidence: c.evidence.items,
    missing: c.missing.items,
    conclusion: c.conclusion,
    dataResult: c.data,
    version: n,
  })
  const files = {}
  fs.mkdirSync(dir, { recursive: true })
  for (const [ext, text] of Object.entries({
    html: renderHtml(model),
    md: renderMarkdown(model),
    json: JSON.stringify(renderJson(model), null, 2),
  })) {
    files[ext] = path.join(dir, 'diagnosis.' + ext)
    fs.writeFileSync(files[ext], text, 'utf8')
  }
  c.reports.push(files)
  c.caseFiles = writeCase(dir, knowledge)
}

async function review(c, a, ev, missing) {
  check(c.status === 'reviewing', '请先完成或提交所有就绪任务')
  check(a.summary?.trim() && ['conclude', 'dispatch', 'ask_user', 'pause'].includes(a.action), '缺少摘要或动作')
  await unchanged(
    c,
    c.inputs.map((x) => x.path),
  )
  resolveMissing(missing, a.resolutions)
  for (const m of a.missing_data || []) missing.request(m)
  const { conclusion: k } = normalizeReview(a)
  for (const row of [...k.confirmed, ...k.likely, ...k.hypotheses, ...k.excluded, ...k.rootCauses])
    check(
      row.evidenceIds.every((key) => ev.get(key) && !ev.get(key).historical),
      '无效或过期证据编号，请检查 insight_status',
    )
  const available = ev.list().filter((e) => !e.historical)
  for (const item of k.confirmed) item.confidence = 'confirmed'
  for (const item of k.likely) item.confidence = 'likely'
  lintConclusions(k, available)
  adjudicate(c, a, k.rootCauses)
  for (const group of ['confirmed', 'likely', 'excluded']) {
    const rows = k[group]
    k[group] = []
    for (const item of rows) {
      const target =
        item.confidence === 'hypothesis' ? 'hypotheses' : item.confidence === 'likely' ? 'likely' : group
      k[target].push(item)
    }
  }
  if (a.action === 'conclude') {
    check(!k.lintIssues.length, '请先修正结论等级或引用：' + k.lintIssues.join('；'))
    check(
      available.length &&
        [...k.confirmed, ...k.likely, ...k.hypotheses, ...k.rootCauses, ...k.excluded].some(
          (x) => x.evidenceIds.length,
        ),
      '缺少有效证据关联，可改用 ask_user 或 pause',
    )
    check(
      !k.contradictions.some((x) => x.resolution !== 'resolved') &&
        (ev.conflicts().every(x => c.hypothesisLedger?.some(h => !h.historical && h.id === x.hypothesis && h.decision)) ||
          a.conflict_resolution?.trim()),
      '请先复核分歧，补充 conflict_resolution 或暂停',
    )
    check(!missing.pending().some((m) => m.priority === 'P0'), '仍有关键缺失项，请先处理')
  }
  if (a.conflict_resolution) k.recommendations.push('分歧复核依据：' + a.conflict_resolution)
  if (k.lintIssues.length) k.summary = '注意：部分判断缺乏依据，已下调等级，以分级结论为准。' + k.summary
  c.conclusion = k
  c.caseNotes = a.case_notes
  c.stalled = ev.list().length === c.rounds.at(-1).initialEvidence ? c.stalled + 1 : 0
  c.status = { ask_user: 'waiting_for_data', dispatch: 'planning', pause: 'paused', conclude: 'concluded' }[
    a.action
  ]
  if (c.status === 'planning' && (c.stalled >= 2 || c.cycle >= 5)) {
    c.status = 'paused'
    c.notices.push('达到本轮上限或连续两轮没有新增证据，等待新线索。')
  }
  if (c.status === 'waiting_for_data' && !missing.pending().length) {
    c.status = 'paused'
    c.notices.push('没有可追问的新数据，已停止重复追问。')
  }
  closeRound(c, c.status)
  if (c.status === 'concluded') c.concludedAt = nowIso()
  publish(c)
}

export async function execute(op, args = {}) {
  const a = redactDeep(args),
    skills = catalog()
  if (op === 'skills') {
    if (!a.name) return { version, skills: [...skills.values()] }
    const skill = skills.get(a.name)
    check(skill, '未知 Skill')
    const source = fs.readFileSync(path.join(skill.dir, 'SKILL.md'), 'utf8')
    const offset = a.offset ?? 0
    check(offset >= 0 && offset <= source.length, 'offset 越界')
    return {
      version,
      skill,
      instructions: source.slice(offset, offset + 6000),
      next_offset: offset + 6000 < source.length ? offset + 6000 : null,
    }
  }
  if (op === 'doctor') {
    const { DatabaseSync } = await import('node:sqlite')
    const db = new DatabaseSync(':memory:')
    db.close()
    const errors = []
    const expected = ['issue-analyzer','cluster-analysis','cluster-compare','prof-compare','ascend-dump-analyzer','ibmc-analyzer','cpu-host-performance']
    for (const name of expected) if (!skills.has(name)) errors.push('缺少技能 ' + name + '，请重新解压完整包')
    if (!python()) errors.push('未找到 Python 3，请安装或设置 INSIGHT_PYTHON')
    if (Number(process.versions.node.split('.')[0]) < 24) errors.push('请使用 Node.js 24 或更高版本')
    const { default: io } = await import('node:fs')
    const { default: paths } = await import('node:path')
    try {
      io.mkdirSync(home,{recursive:true,mode:0o700})
      io.rmdirSync(io.mkdtempSync(paths.join(home,'.probe-')))
    } catch { errors.push('案例目录不可写，请检查 INSIGHT_HOME') }
    const { spawnSync } = await import('node:child_process')
    const prof = spawnSync('msprof-analyze',['--version'],{timeout:4000,windowsHide:true}).status === 0
    return {
      ok: !errors.length, errors, optional_msprof: prof ? 'available' : '未确认可用，部分 Prof 分析需预生成结果',
      version,
      node: process.version,
      sqlite: true,
      python: python(),
      home,
      skills: summary(skills).map((x) => x.name),
      model: 'host',
      network: 'none',
    }
  }
  const db = await openStore()
  try {
    if (op === 'list') return { cases: db.list() }
    check(op === 'analyze' || a.case_id, '需要 case_id')
    if (!a.case_id) check(a.message?.trim(), '需要用户原话')
    let c = a.case_id ? db.get(a.case_id) : seed(a.message)
    // Persist expiry even when an old lease holder tries to submit a stale result.
    if (expire(c)) {
      try { db.save(c, c.revision) }
      catch (err) {
        if (err.code !== 'REVISION_CONFLICT') throw err
        c = db.get(a.case_id)
      }
    }
    let claimed
    const ev = new EvidenceManager(null, c.id),
      missing = new MissingDataManager(null, c.id)
    ev.data = c.evidence
    missing.data = c.missing
    if (op !== 'status') {
      if (a.case_id) check(c.revision === a.revision, '请先调用 insight_status 获取最新 revision')
      if (op !== 'analyze') check(!stale(c, skills).length, '分析版本已变化，请用 insight_analyze 重新规划')
      if (op === 'analyze') {
        await analyze(c, a, missing, skills)
        c.historyMatches = a.use_history ? matchHistory(c, db.history(c.id)) : []
      }
      else if (op === 'plan') await plan(c, a, skills)
      else if (op === 'claim') {
        claimed = ready(c).find(t => t.id === a.task_id)
        check(c.status === 'analyzing' && claimed, '任务不可领取，请刷新 insight_status')
        await unchanged(c, claimed.inputPaths)
        claim(c, claimed, a.owner)
      }
      else if (op === 'heartbeat') heartbeat(c, a)
      else if (op === 'submit') await submit(c, a, skills, ev, missing)
      else if (op === 'review') await review(c, a, ev, missing)
      else throw Error('未知操作')
      try { db.save(c, c.revision) }
      catch (err) {
        // A losing claimant has never seen this directory. Only remove it if empty.
        if (claimed) {
          try { fs.rmdirSync(claimed.outputDir) } catch {}
        }
        throw err
      }
    }
    const response = result(c, skills, ev, missing)
    if (claimed) response.claimed = {
      task_id: claimed.id, lease_id: claimed.lease.id, expires_at: claimed.lease.expiresAt,
      job: describeTask(claimed, response.python, skills),
    }
    return response
  } finally {
    db.close()
  }
}

import { check } from './local.js'

const unique = items => [...new Set(items)]
const key = s => s.trim().replace(/\s+/g, ' ').toLowerCase()
const direct = e => ['file', 'tool'].includes(e?.origin) && !e.historical
const byId = c => new Map(c.evidence.items.filter(e => !e.historical).map(e => [e.id, e]))
const active = c => (c.hypothesisLedger ?? []).filter(h => !h.historical)
function get(c, id) {
  const h = active(c).find(h => h.id === id)
  check(h, '未知或过期假设 ' + id)
  return h
}

function register(c, text, needs, source) {
  check(text.trim() && text.length <= 400 && !/^h\d+$/i.test(text.trim()), '假设须为具体描述，最多 400 字')
  c.hypothesisLedger ??= []
  let h = active(c).find(row => key(row.text) === key(text))
  if (!h) {
    const id = 'H' + String(c.hypothesisLedger.length + 1).padStart(3, '0')
    h = { id, text: text.trim(), needs: [], sources: [], decisions: [], status: 'open', supporting: [], refuting: [] }
    c.hypothesisLedger.push(h)
  }
  if (needs?.trim()) h.needs = unique([...h.needs, needs.trim().slice(0, 300)])
  h.sources = unique([...h.sources, source])
  return h
}

export function propose(c, rows = [], source = 'lead') {
  for (const row of rows) register(c, row.text, row.needs, source)
}

export function linkEvidence(c, e, task) {
  for (const side of ['supports', 'refutes']) {
    e[side] = unique(e[side].map(s => /^h\d+$/i.test(s.trim())
      ? get(c, s.trim().toUpperCase()).id : register(c, s, '', task.id).id))
  }
  check(!e.supports.some(id => e.refutes.includes(id)), '同一证据不能同时支持和反驳同一假设')
}

function reopen(h) {
  delete h.decision
  h.status = h.supporting.length ? (h.refuting.length ? 'conflicted' : 'supported')
    : h.refuting.length ? 'challenged' : 'open'
}

export function refresh(c) {
  const evidence = [...byId(c).values()]
  for (const h of active(c)) {
    const supporting = evidence.filter(e => e.supports.includes(h.id)).map(e => e.id)
    const refuting = evidence.filter(e => e.refutes.includes(h.id)).map(e => e.id)
    if (h.supporting.length !== supporting.length || h.refuting.length !== refuting.length) {
      Object.assign(h, { supporting, refuting })
      reopen(h)
    }
  }
}

export function focusTask(c, t, spec) {
  if (spec.history_case_id !== undefined) {
    const ref = c.historyMatches?.find(x => x.case_id === spec.history_case_id)
    check(ref, '请从本轮 history_matches 选择参考案例')
    t.reference = { case_id: ref.case_id, revision: ref.revision, reason: spec.reason }
  }
  if (spec.recheck !== undefined)
    check(spec.hypothesis_id && spec.recheck.trim(), '复核需要 hypothesis_id 和具体问题')
  if (spec.hypothesis_id === undefined) return
  const h = get(c, spec.hypothesis_id)
  if (spec.recheck) {
    check(h.supporting.length || h.refuting.length || h.sources.some(s => s !== 'lead'), '首次取证请只传 hypothesis_id')
    reopen(h)
  }
  t.focus = { hypothesis_id: h.id, text: h.text, needs: [...h.needs], question: spec.recheck,
    prior_evidence: unique([...h.supporting, ...h.refuting]) }
}

// Rewording the same file line can create another E identifier but adds no observation.
const location = e => JSON.stringify([e.source.file, Number(e.source.location?.replace(/^(L|line )/i, ''))])
function checks(c, evidence) {
  const seen = new Set(), fresh = new Map()
  for (const e of evidence.values()) {
    if (!direct(e)) continue
    const at = location(e)
    if (!seen.has(at)) fresh.set(e.id, e)
    seen.add(at)
  }
  return (c.tasks || []).filter(t => !t.historical && t.focus?.question).map(t => {
    const { hypothesis_id, question, prior_evidence } = t.focus
    const ids = [...fresh.values()].filter(e => e.source.taskId === t.id &&
      (e.supports.includes(hypothesis_id) || e.refutes.includes(hypothesis_id))).map(e => e.id)
    const usable = ['completed', 'partial'].includes(t.status)
    return { task_id: t.id, round: t.round, skill: t.skill, hypothesis_id, question, prior_evidence,
      evidence: usable ? ids : [], status: usable ? (ids.length ? 'observed' : 'insufficient') : t.status }
  })
}

function decide(c, decisions, evidence) {
  const seen = new Set(), rechecks = checks(c, evidence)
  for (const d of decisions) {
    const h = get(c, d.id), ids = unique(d.evidence)
    check(!seen.has(h.id) && d.reason.trim(), '重复裁决或缺少裁决依据 ' + h.id)
    seen.add(h.id)
    const all = unique([...h.supporting, ...h.refuting])
    check(ids.every(id => evidence.has(id) && all.includes(id)), '裁决仅可引用本案关联证据 ' + h.id)
    if (h.supporting.length && h.refuting.length && d.status !== 'open')
      check(all.every(id => ids.includes(id)), '须覆盖全部正反证据 ' + h.id)
    if (['confirmed', 'refuted'].includes(d.status)) {
      const side = d.status === 'confirmed' ? h.supporting : h.refuting
      check(ids.some(id => side.includes(id) && direct(evidence.get(id))), '缺少对应方向的直接证据 ' + h.id)
      const tasks = rechecks.filter(x => x.hypothesis_id === h.id)
      const last = tasks.at(-1)?.round
      for (const t of tasks.filter(t => t.round === last)) {
        check(t.evidence.length, '复核未取得新增直接证据，请补查或暂缓 ' + t.task_id)
        check(t.evidence.some(id => ids.includes(id)), '请引用复核证据 ' + t.task_id)
      }
    }
    h.decisions.push({ ...d, evidence: ids, round: c.rounds.length })
    if (d.status === 'open') reopen(h)
    else {
      h.status = d.status
      h.decision = h.decisions.at(-1)
    }
  }
}

function chainView(c, chain, evidence) {
  const h = get(c, chain.hypothesis_id)
  check(chain.links.length >= 2 && chain.scope.trim() && chain.alternative.trim(), '因果链至少两段，须说明对齐范围和竞争解释')
  const visited = new Set(), gaps = [], skills = new Set(), observations = new Set()
  let tail
  const links = chain.links.map((link, i) => {
    const from = key(link.from), to = key(link.to)
    check(from && to && link.mechanism.trim() && (!i || from === tail), '因果链断开或缺少机制')
    visited.add(from)
    check(!visited.has(to), '因果链不能成环')
    tail = to
    const sources = unique(link.evidence).map(id => {
      check(evidence.has(id), '因果链引用无效或过期证据 ' + id)
      return evidence.get(id)
    })
    const verified = sources.filter(e => direct(e) && e.source.skill && h.supporting.includes(e.id))
    if (!verified.length) gaps.push('第 ' + (i + 1) + ' 段缺少支持假设的专项直接证据')
    else if (!verified.some(e => h.decision?.evidence.includes(e.id)))
      gaps.push('第 ' + (i + 1) + ' 段的证据尚未纳入裁决')
    if (verified.length && verified.every(e => observations.has(location(e))))
      gaps.push('第 ' + (i + 1) + ' 段仅重复前段观察')
    for (const e of verified) {
      skills.add(e.source.skill)
      observations.add(location(e))
    }
    return { ...link, skills: unique(verified.map(e => e.source.skill)) }
  })
  if (skills.size < 2 || observations.size < 2) gaps.push('需要至少两个不同专项、两处直接观察')
  if (h.status !== 'confirmed') gaps.push('缺少关联的已确认假设裁决')
  return { ...chain, links, skills: [...skills], gaps, status: gaps.length ? 'candidate' : 'supported' }
}

export function adjudicate(c, a, roots) {
  const evidence = byId(c)
  decide(c, a.hypothesis_decisions || [], evidence)
  if (a.causal_chains !== undefined) c.causalChains = a.causal_chains
  const view = reasoning(c)
  for (const r of roots) {
    if (r.hypothesis_id === undefined) {
      const linked = active(c).some(h => r.evidenceIds.some(id =>
        h.supporting.includes(id) || h.refuting.includes(id)))
      check(r.confidence !== 'confirmed' || !linked, '已确认根因引用了假设证据，请指定 hypothesis_id')
      continue
    }
    const h = get(c, r.hypothesis_id)
    check(h.status !== 'refuted', '根因关联了已否决的假设 ' + h.id)
    if (r.confidence === 'confirmed') {
      check(h.status === 'confirmed' && r.evidenceIds.some(id =>
        h.supporting.includes(id) && direct(evidence.get(id)) && h.decision.evidence.includes(id)),
      '已确认根因需要同一假设裁决的支持证据 ' + h.id)
      check(!view.causal_chains.some(x => x.hypothesis_id === h.id && x.status === 'candidate'),
        '关联因果链仍有证据缺口 ' + h.id)
    }
  }
  if (a.action === 'conclude') {
    const unresolved = view.review_queue.filter(row => row.priority === 'P0')
    check(!unresolved.length, '请先裁决冲突或复核任务 ' + unresolved.map(row => row.hypothesis_id).join(', '))
  }
}

export function reasoning(c) {
  const hypotheses = active(c), evidence = byId(c)
  const rechecks = checks(c, evidence)
  const causal_chains = (c.causalChains || []).map(x => chainView(c, x, evidence))
  const review_queue = hypotheses.flatMap(h => {
    const gaps = unique(causal_chains.filter(x => x.hypothesis_id === h.id).flatMap(x => x.gaps))
    if (h.decision && !(h.status === 'confirmed' && gaps.length)) return []
    const last = rechecks.findLast(t => t.hypothesis_id === h.id)
    const ids = unique([...h.supporting, ...h.refuting])
    const skills = unique([...ids.map(id => evidence.get(id)?.source.skill),
      ...c.tasks.filter(t => h.sources.includes(t.id)).map(t => t.skill)].filter(Boolean))
    const conflict = h.status === 'conflicted'
    return { hypothesis_id: h.id, priority: conflict || (last && !h.decision) ? 'P0' : 'P1',
      reason: conflict ? '正反证据冲突' : gaps.length ? '因果链待补证' : last ? '复核待裁决 · ' + last.status : '假设待核实',
      question: [...gaps, ...h.needs].join('；') || '核对同一对象和时间窗，哪些新观察可以证实或排除“' + h.text + '”？',
      evidence: ids, skills }
  }).sort((a, b) => a.priority.localeCompare(b.priority))
  return { hypotheses, review_queue, rechecks, causal_chains,
    history_matches: c.historyMatches || [],
    history_usage: (c.tasks || []).filter(t => !t.historical && t.reference).map(t => ({ task_id: t.id, ...t.reference })) }
}

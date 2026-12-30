import { buildCase } from './case.js'
import { redact } from './util.js'

// History is untrusted context for the lead. Do not expose evidence, paths, turns or commands.
const brief = text => redact(String(text || ''))
  .replace(/(?:[a-z]:[\\/]|\\\\|\/)[^\s，。；]*/gi, '[路径]')
  .replace(/\b(?:[ETMH]\d{3,}|(?:\d{1,3}\.){3}\d{1,3})\b/gi, '[已省略]')
  .replace(/\s+/g, ' ').trim().slice(0, 160)

const common = new Set(['问题','分析','出现','诊断','发生','异常','故障','请帮','帮我','报告','npu','ascend','error','log','prof'])
function tokens(text) {
  const words = new Set()
  for (const part of brief(text).toLowerCase().match(/[\p{Script=Han}]+|[a-z][a-z0-9_-]{2,}/gu) || []) {
    if (/^[a-z]/.test(part)) words.add(part)
    else for (let i = 1; i < part.length; i++) words.add(part.slice(i - 1, i + 1))
  }
  return [...words].filter(w => !common.has(w))
}

export function matchHistory(c, rows) {
  const query = tokens(c.problem + ' ' + c.turns.at(-1).text)
  const kinds = new Set(c.data?.kinds || [])
  const matches = []
  for (const past of rows) {
    if (past.id === c.id || past.status !== 'concluded') continue
    let model
    try { model = buildCase(past, past.caseNotes) }
    catch { continue } // Ignore incomplete or incompatible snapshots.
    if (!['L2', 'L3'].includes(model.maturity)) continue
    const { symptom, scope } = model.problem_profile
    const words = tokens(symptom)
    const overlap = words.filter(x => query.includes(x))
    if (overlap.length < 2 && !overlap.some(x => x.length >= 3)) continue
    const shared = (past.data?.kinds || []).filter(kind => kinds.has(kind))
    const score = 2 * overlap.length / (words.length + query.length)
      + (shared.length ? 0.1 : 0) + (model.maturity === 'L3' ? 0.05 : 0)
    matches.push({ score, case_id: past.id, revision: past.revision, maturity: model.maturity,
      symptom: brief(symptom), scope: brief(scope), matched_terms: overlap.slice(0, 8), shared_inputs: shared,
      prior_causes: model.root_causes.slice(0, 3).map(r => brief(r.title)),
      checks: model.golden_path.filter(s => !s.pending).slice(0, 3).map(s => brief(s.check)),
      suggested_skills: [...new Set((past.tasks || []).filter(t => !t.historical && t.skill && t.status === 'completed')
        .map(t => t.skill))].slice(0, 3) })
  }
  return matches.sort((a, b) => b.score - a.score).slice(0, 3).map(({ score, ...match }) => match)
}

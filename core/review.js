import { toArray, toStr, truncate } from './util.js'
const NEXT_ACTIONS = new Set(['conclude', 'dispatch', 'ask_user', 'stop_no_progress', 'review_conflict'])
const HYPO_STATUS = new Set(['open', 'confirmed', 'refuted', 'dropped'])

export function validateReview(data) {
  const errors = []
  if (!toStr(data?.summary)) errors.push('缺少 summary')
  if (!NEXT_ACTIONS.has(data?.next?.action)) errors.push('next.action 必须是枚举值之一')
  for (const rc of toArray(data?.root_causes)) if (!toStr(rc?.title)) errors.push('root_causes[].title 缺失')
  return errors
}

function normalizeItem(raw) {
  if (typeof raw === 'string') return { title: raw, evidenceIds: [] }
  const ids = toArray(raw?.evidenceIds ?? raw?.evidence ?? raw?.evidence_ids)
    .map(toStr)
    .filter(Boolean)
  return {
    title: truncate(toStr(raw?.title), 300),
    evidenceIds: ids,
    impact: toStr(raw?.impact) || undefined,
    needs: toStr(raw?.needs) || undefined,
    reason: toStr(raw?.reason) || undefined,
    id: toStr(raw?.id) || undefined,
    status: HYPO_STATUS.has(raw?.status) ? raw.status : undefined,
  }
}

export function normalizeReview(raw) {
  const conclusion = {
    summary: truncate(toStr(raw?.summary), 3000),
    confirmed: toArray(raw?.confirmed)
      .map(normalizeItem)
      .filter((i) => i.title),
    likely: toArray(raw?.likely)
      .map(normalizeItem)
      .filter((i) => i.title),
    hypotheses: toArray(raw?.hypotheses)
      .map(normalizeItem)
      .filter((i) => i.title),
    excluded: toArray(raw?.excluded)
      .map(normalizeItem)
      .filter((i) => i.title),
    unknown: toArray(raw?.unknown)
      .map(normalizeItem)
      .filter((i) => i.title),
    contradictions: toArray(raw?.contradictions)
      .map((c) => ({
        between: toArray(c?.between).map(toStr).filter(Boolean),
        description: truncate(toStr(c?.description), 600),
        resolution: ['resolved', 'needs_review', 'unresolved'].includes(c?.resolution)
          ? c.resolution
          : 'unresolved',
        evidenceIds: toArray(c?.evidenceIds ?? c?.evidence)
          .map(toStr)
          .filter(Boolean),
        note: truncate(toStr(c?.note), 600),
      }))
      .filter((c) => c.description),
    rootCauses: toArray(raw?.root_causes ?? raw?.rootCauses)
      .map((rc) => ({
        title: truncate(toStr(rc?.title), 300),
        hypothesis_id: rc?.hypothesis_id,
        confidence: ['confirmed', 'likely', 'hypothesis'].includes(rc?.confidence)
          ? rc.confidence
          : 'hypothesis',
        evidenceIds: toArray(rc?.evidenceIds ?? rc?.evidence ?? rc?.evidence_ids)
          .map(toStr)
          .filter(Boolean),
        impact: truncate(toStr(rc?.impact), 500),
        fix: truncate(toStr(rc?.fix), 1000),
        risk: truncate(toStr(rc?.risk), 500),
        verification: truncate(toStr(rc?.verification), 800),
      }))
      .filter((rc) => rc.title),
    recommendations: toArray(raw?.recommendations)
      .map((x) => truncate(toStr(x), 600))
      .filter(Boolean),
    verification: toArray(raw?.verification)
      .map((x) => truncate(toStr(x), 600))
      .filter(Boolean),
  }
  const next = {
    action: NEXT_ACTIONS.has(raw?.next?.action) ? raw.next.action : 'stop_no_progress',
    reason: truncate(toStr(raw?.next?.reason), 600),
    skills: toArray(raw?.next?.skills)
      .map((s) => ({
        name: toStr(s?.name),
        objective: truncate(toStr(s?.objective), 400),
        reason: truncate(toStr(s?.reason), 400),
        dependsOn: toArray(s?.depends_on).map(toStr).filter(Boolean),
      }))
      .filter((s) => s.name),
  }
  const missingData = toArray(raw?.missing_data)
    .map((m) => ({
      name: truncate(toStr(m?.name), 120),
      priority: ['P0', 'P1', 'P2'].includes(m?.priority) ? m.priority : 'P1',
      reason: truncate(toStr(m?.reason), 400),
      hypothesis: truncate(toStr(m?.hypothesis), 300),
      dataKinds: toArray(m?.data_kinds).map(toStr).filter(Boolean),
      namePatterns: toArray(m?.name_patterns).map(toStr).filter(Boolean),
      howToCollect: truncate(toStr(m?.how_to_collect), 2000),
      alternatives: toArray(m?.alternatives).map(toStr).filter(Boolean),
    }))
    .filter((m) => m.name)
  const dataSufficiency = toArray(raw?.data_sufficiency)
    .map((d) => ({
      name: toStr(d?.name),
      sufficient: d?.sufficient === true,
      note: truncate(toStr(d?.note), 400),
    }))
    .filter((d) => d.name)
  return { conclusion, next, missingData, dataSufficiency }
}

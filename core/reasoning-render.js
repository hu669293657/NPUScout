const labels = {
  open: '待验证', supported: '有支持', challenged: '有反证', conflicted: '存在分歧',
  confirmed: '已确认', refuted: '已排除', deferred: '暂缓判断',
  observed: '已取得新证据', insufficient: '无新增直接证据', failed: '执行失败',
  timeout: '超时', cancelled: '已取消', waiting_for_data: '等待数据',
}
const join = x => x.join('、') || '无'
export function reasoningGroups(r) {
  if (!r) return []
  const groups = [
    ['假设与裁决', r.hypotheses.map(h => [
      h.id + ' · ' + labels[h.status] + ' · ' + h.text,
      '支持 ' + join(h.supporting) + '　反证 ' + join(h.refuting),
      ...h.needs.map(s => '检验条件 · ' + s),
      ...h.decisions.map(d => '第 ' + d.round + ' 轮 · ' + labels[d.status] + ' · ' + d.reason + '（' + join(d.evidence) + '）'),
    ])],
    ['待复核问题', r.review_queue.map(x => [x.priority + ' · ' + x.hypothesis_id + ' · ' + x.reason, x.question])],
    ['针对性复核', r.rechecks.map(x => [
      x.task_id + ' · ' + x.hypothesis_id + ' · ' + (x.skill || '通用分析') + ' · ' + (labels[x.status] || x.status),
      x.question, '原证据 ' + join(x.prior_evidence) + '　新增 ' + join(x.evidence),
    ])],
    ['跨专项因果链', r.causal_chains.map(x => [
      x.hypothesis_id + ' · ' + (x.status === 'supported' ? '有跨专项证据支持' : '候选解释') + ' · ' + x.scope,
      ...x.links.map(l => l.from + ' → ' + l.to + '　' + l.mechanism + '（' + join(l.skills) + ' · ' + join(l.evidence) + '）'),
      '竞争解释 · ' + x.alternative, ...x.gaps.map(g => '待补 · ' + g),
    ])],
    ['历史 CASE 参考（仅用于选择检查方向）', [
      ...r.history_matches.map(x => [
        x.case_id + ' · r' + x.revision + ' · ' + x.maturity + ' · ' + x.symptom,
        '适用范围 · ' + x.scope + '　共同线索 · ' + join(x.matched_terms),
        '旧案根因 · ' + join(x.prior_causes), '可参考的检查 · ' + join(x.checks),
      ]),
      ...r.history_usage.map(x => [x.task_id + ' 参考 ' + x.case_id + ' · r' + x.revision, x.reason]),
    ]],
  ]
  return groups.filter(([, rows]) => rows.length)
}

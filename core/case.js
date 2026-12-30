import fs from 'node:fs'
import path from 'node:path'
import { check, version } from './local.js'
import { renderCase } from './case-render.js'
import { reasoning } from './reasoning.js'

const filled = value => !!value?.trim() && value.trim() !== '（未提供）'
const uniq = items => [...new Set(items)]
const identifier = i => 'R' + String(i + 1).padStart(3, '0')
export function buildCase(c, notes = {}, revision = c.revision) {
  const k = c.conclusion
  check(k, '尚无复核结果，无法沉淀')
  const byId = new Map(c.evidence.items.filter(e => !e.historical).map(e => [e.id,e]))
  const direct = id => ['file','tool'].includes(byId.get(id)?.origin)
  const used = new Set()
  function refs(ids = []) {
    for (const id of ids) {
      check(byId.has(id), '无效或历史证据 ' + id)
      used.add(id)
    }
    return uniq(ids)
  }
  const gaps = []
  const extras = new Map()
  for (const item of notes.causes || []) {
    check(!extras.has(item.id) && k.rootCauses.some((_,i)=>identifier(i)===item.id), '重复或未知根因 ' + item.id)
    extras.set(item.id,item)
  }
  const causes = k.rootCauses.map((r,i) => {
    const id = identifier(i), n = extras.get(id) || {}
    const evidence = refs([...r.evidenceIds,...(n.additional_evidence || [])])
    check(!n.severity || filled(n.reason), id+' 需要严重程度依据')
    const result = n.result || {}
    const proof = refs(result.evidence)
    if (result.status && result.status !== '待验证') {
      check([result.action,result.before,result.after,result.conditions].every(filled) &&
        proof.some(x=>direct(x) && !evidence.includes(x)), id+' 缺少实际措施、对照条件、前后结果或独立复测证据')
    }
    const row = {
      id, title: n.label?.trim() || r.title, original_title:r.title,
      hypothesis_id: r.hypothesis_id,
      severity:n.severity || '待评级', reason:n.reason || '', confidence:r.confidence,
      impact:n.impact || r.impact, causal_links:n.causal_links || [], evidence,
      solutions:n.solutions?.length ? n.solutions : [r.fix].filter(filled),
      risk:n.risk || r.risk, verification:n.verification || r.verification,
      verification_results:{...result,status:result.status || '待验证',evidence:proof}
    }
    if (!row.solutions.some(filled)) gaps.push(id+' 缺解决方案')
    if (!evidence.some(direct)) gaps.push(id+' 缺直接证据')
    if (!row.severity.startsWith('P') || !row.causal_links.some(filled) ||
        ![row.impact,row.verification,row.risk].every(filled)) gaps.push(id+' 评级、因果、影响、风险或验证方法不完整')
    return row
  }).sort((a,b)=>(a.severity < b.severity ? -1 : a.severity > b.severity ? 1 : 0))
  if (!causes.length) gaps.push('尚未定位根因')
  const retrospective = [...(notes.retrospective || [])]
  if (!retrospective.length) {
    for (const x of k.contradictions) retrospective.push({kind:'判断分歧',issue:x.description,
      correction:x.note || '待复核',prevention:'待总结'})
    gaps.push('需补充分析复盘')
  }
  const golden_path = (notes.golden_path || []).map(s=>{
    const evidence = refs(s.evidence)
    check(s.pending || evidence.some(direct), '已完成的诊断步骤需要直接证据，未验证步骤请标记 pending')
    return {...s,evidence}
  })
  if (retrospective.some(x=>![x.kind,x.issue,x.correction,x.prevention].every(filled))) gaps.push('复盘内容不全')
  if (!golden_path.some(s=>!s.pending) || golden_path.some(s=>![s.check,s.next].every(filled))) gaps.push('需补充诊断路径')
  if (!filled(notes.profile?.symptom) || !filled(notes.profile?.scope)) gaps.push('问题或适用范围待补')
  if (!causes.length) for (const item of k.confirmed) refs(item.evidenceIds)
  const located = !gaps.length && causes.every(r=>r.confidence==='confirmed') && c.status==='concluded'
  const fixed = located && causes.every(r=>r.verification_results.status==='有效') && !golden_path.some(s=>s.pending)
  const trace = reasoning(c)
  for (const h of trace.hypotheses) refs([...h.supporting, ...h.refuting])
  for (const chain of trace.causal_chains) for (const link of chain.links) refs(link.evidence)
  return {
    reasoning: trace,
    schema:'npuscout/case@1', case_id:c.id,revision,version,generated_at:new Date().toISOString(),
    maturity:fixed?'L3':located?'L2':'L1',diagnosis_status:c.status,quality_gaps:gaps,
    problem_profile:{symptom:c.problem,...notes.profile},root_causes:causes,
    facts:causes.length?[]:k.confirmed,missing:c.missing.items.filter(m=>m.status==='requested').map(m=>m.name),
    evidence:[...used].sort().map(id=>{
      const e=byId.get(id)
      return {id,origin:e.origin,summary:e.summary,excerpt:e.excerpt,metric:e.metric,
        file:e.source.file && path.basename(e.source.file),line:e.source.location,task:e.source.taskId}
    }),
    retrospective,improvement_actions:notes.improvement_actions || [],golden_path
  }
}

export function writeCase(dir, model) {
  const files={}
  const contents = {...renderCase(model),json:JSON.stringify(model,null,2)}
  fs.mkdirSync(dir,{recursive:true})
  for (const [ext,data] of Object.entries(contents)) {
    files[ext]=path.join(dir,'case.'+ext)
    fs.writeFileSync(files[ext],data,{flag:'wx'})
  }
  return files
}

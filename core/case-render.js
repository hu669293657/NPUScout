import { reasoningGroups } from './reasoning-render.js'

const css = `
*{box-sizing:border-box}body{margin:0;background:#f3f6f6;color:#162d36;font:16px/1.75 "Segoe UI","Microsoft YaHei",sans-serif}
main{max-width:1060px;margin:auto;padding:36px 24px 72px}
header{background:#103440;color:white;padding:32px 36px;border-radius:16px;border-top:5px solid #29c3a5}
header small{color:#9de6d6;letter-spacing:1px}header p{color:#d3e7ea;margin:6px 0}
h1{font-size:clamp(24px,4vw,34px);line-height:1.4;margin:14px 0}
h2{margin:32px 0 14px;font-size:23px}h3{margin:0 0 12px;font-size:20px;color:#164e5d}
article{background:white;border:1px solid #dbe6e6;padding:24px 28px;margin:15px 0;border-radius:12px;break-inside:avoid}
strong{color:#05675f}p{margin:9px 0}a{color:#06675e;text-underline-offset:4px}
table{border-collapse:collapse;width:100%;font-size:15px;background:white}
th,td{text-align:left;padding:12px 14px;border-bottom:1px solid #dae4e5;vertical-align:top}
th{color:#486268;background:#e3eeee;white-space:nowrap}td:first-child{white-space:nowrap;font-weight:600}
div{overflow:auto;margin:14px 0}code{display:block;white-space:pre-wrap;overflow-wrap:anywhere;color:#527078;font-size:13px}
aside{background:#e7f5f1;border-left:4px solid #148171;padding:12px 18px;margin:14px 0}
li{margin:8px 0}ol{padding-left:24px}li::marker{color:#087b73;font-weight:bold}
@media(max-width:650px){main{padding:14px}article,header{padding:18px}table{min-width:580px}}
@media print{body{background:white;font-size:12px}header{background:white;color:#103440;padding:8px}header p,header small{color:#164e5d}main{padding:0}div{overflow:visible}table{min-width:0;font-size:12px}th,td{padding:6px}tr,h2,h3{break-inside:avoid}h2,h3{break-after:avoid}}
`
const esc = s=>String(s??'').replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;')
const md = s=>esc(s).replace(/([\\*`_\[\]|])/g,'\\$1').replace(/[\r\n]+/g,' ')
const confidence = {confirmed:'已确认',likely:'高可能',hypothesis:'待验证'}
export function renderCase(m) {
  const p=m.problem_profile, roots=m.root_causes
  const title=p.title||p.symptom
  const meta=['NPUScout',m.case_id,'rev '+m.revision,({L1:'L1 诊断记录',L2:'L2 定位案例',L3:'L3 闭环案例'})[m.maturity]].join('  ·  ')
  const html=['<!doctype html><html lang="zh-CN"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>'+esc(title)+'</title><style>'+css+'</style><main><header><small>'+esc(meta)+'</small><h1>'+esc(title)+'</h1>']
  const lines=['# '+md(title),md(meta)]
  function line(label,value){
    if(!value) return
    html.push('<p>'+(label?'<b>'+esc(label)+'</b>　':'')+esc(value)+'</p>')
    lines.push((label?'**'+md(label)+'**　':'')+md(value))
  }
  function heading(t){html.push('<h2>'+esc(t)+'</h2>');lines.push('## '+md(t))}
  function open(t){html.push('<article><h3>'+esc(t)+'</h3>');lines.push('### '+md(t))}
  function close(){html.push('</article>')}
  function note(t){html.push('<aside>'+esc(t)+'</aside>');lines.push('> '+md(t))}
  function list(items){
    if(!items.length)return
    html.push('<ol>'+items.map(x=>'<li>'+esc(x)+'</li>').join('')+'</ol>')
    lines.push(items.map((x,i)=>(i+1)+'. '+md(x)).join('\n'))
  }
  function table(head,rows){
    const data=[head,...rows]
    html.push('<div><table>'+data.map((r,i)=>{
      const tag=i?'td':'th'
      return '<tr>'+r.map(x=>'<'+tag+'>'+esc(x)+'</'+tag+'>').join('')+'</tr>'
    }).join('')+'</table></div>')
    const out=data.map(r=>'| '+r.map(md).join(' | ')+' |')
    out.splice(1,0,'|'+head.map(()=>'---|').join(''))
    lines.push(out.join('\n'))
  }
  if(p.title)line('现象',p.symptom)
  line('范围',p.scope)
  line('影响',p.impact)
  line('结论边界',p.limit)
  html.push('</header>')
  heading('01　根因总览')
  if(roots.length){
    table(['级别','根因或候选机制','可信度','处置结果'],roots.map(r=>[r.severity+' · '+r.id,r.title,confidence[r.confidence],r.verification_results.status]))
    if(roots.some(r=>r.confidence!=='confirmed'))note('按影响排序。候选原因仍需补证，关联影响不可直接相加。')
  } else list(m.facts.map(x=>x.title+' · '+x.evidenceIds.join(' / ')))
  if(m.quality_gaps.length)line('待补充',m.quality_gaps.join('、'))
  if(m.missing.length)line('待采集',m.missing.join('、'))
  if(roots.length)heading('02　逐项定位与解决方案')
  for(const r of roots){
    open(r.id+'　'+r.title)
    if(r.hypothesis_id)line('关联假设',r.hypothesis_id)
    line('评级依据',r.severity+' · '+(r.reason||'待评估'))
    line('影响',r.impact)
    if(r.causal_links.length)note(r.causal_links.join(' → '))
    const evidence=r.evidence.map(id=>m.evidence.find(e=>e.id===id))
    if(evidence.length)table(['证据','关键发现','来源'],evidence.map(e=>[e.id,e.summary,(e.origin==='agent_inference'?'推断 · ':'')+(e.file||e.task||'')+(e.line?' L'+e.line:'')]))
    line('解决方案',r.solutions.length?'按以下条件实施':'待补充')
    list(r.solutions)
    line('风险与回滚',r.risk)
    line('验证方法',r.verification)
    const v=r.verification_results
    line('处置结果',[v.status,v.action,v.conditions,v.before&&v.before+' → '+v.after,...v.evidence].filter(Boolean).join(' · '))
    close()
  }
  if(m.evidence.length){
    html.push('<details><summary>查看证据摘录（'+m.evidence.length+'）</summary>')
    lines.push('### 证据摘录')
    for(const e of m.evidence){
      const s=[e.id,e.file,e.line,e.excerpt||e.summary].filter(Boolean).join(' · ')
      html.push('<code>'+esc(s)+'</code>');lines.push(md(s))
    }
    html.push('</details>')
  }
  heading('03　分析复盘')
  if(!m.retrospective.length)line('','尚未提交复盘。')
  for(const x of m.retrospective){
    open(x.kind+' · '+x.issue)
    line('原因与影响',x.impact);line('纠正过程',x.correction);line('下次如何避免',x.prevention);close()
  }
  if(m.improvement_actions.length){line('改进任务','建议纳入后续迭代');list(m.improvement_actions)}
  heading('04　最短诊断路径')
  if(m.golden_path.length)table(['状态','检查与判断','下一步'],m.golden_path.map(s=>[s.pending?'待验证':'已观察',[s.check,...s.evidence].join(' · '),s.next]))
  else line('','尚无经复核的诊断路径。')
  const groups = reasoningGroups(m.reasoning)
  if (groups.length) heading('05　专家复核记录')
  for (const [title, rows] of groups) {
    open(title)
    for (const [label, ...body] of rows) line(label, body.join('　'))
    close()
  }
  if (groups.length) {
    const shown = new Set(roots.flatMap(r => r.evidence))
    const extra = m.evidence.filter(e => !shown.has(e.id))
    if (extra.length) table(['其他证据','观察与反例','来源'],extra.map(e =>
      [e.id,e.summary,[e.origin,e.task,e.file,e.line && 'L'+e.line].filter(Boolean).join(' · ')]))
  }
  html.push('</main></html>')
  return {html:html.join('\n'),md:lines.join('\n\n')+'\n'}
}

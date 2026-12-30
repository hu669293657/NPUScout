import { createInterface } from 'node:readline'
import { execute } from './engine.js'
import { check, version } from './local.js'
import { redact } from './util.js'

const str = (description) => ({ type: 'string', description })
const obj = (properties, required = []) => ({
  type: 'object',
  properties,
  required,
  additionalProperties: false,
})
const list = (items) => ({ type: 'array', items })
const values = (...choices) => ({ type: 'string', enum: choices })
const text = str('文本'),
  strings = list(text),
  case_id = str('完整案例编号'),
  revision = { type: 'integer', description: '最近一次工具响应中的版本号。续诊和写操作必填' }
const common = { case_id, revision },
  required = ['case_id', 'revision']
const resolutions = list(
  obj(
    {
      id: str('M001 等'),
      status: values('provided', 'unavailable', 'skipped', 'superseded'),
      note: str('处理依据'),
    },
    ['id', 'status', 'note'],
  ),
)
const missing_data = list(
  obj(
    {
      name: text,
      reason: text,
      priority: values('P0', 'P1', 'P2'),
      hypothesis: text,
      how_to_collect: text,
      alternatives: strings,
    },
    ['name', 'reason'],
  ),
)
const evidence = list(
  obj(
    {
      metric_name: text, metric_value: text, metric_unit: text,
      origin: values('file', 'tool', 'agent_inference'),
      summary: text,
      file: str('授权输入或本任务输出文件的绝对路径'),
      location: str('从 1 起算的 UTF-8 行号，如 23'),
      excerpt: str('该行可原样匹配的非空摘录'),
      supports: list(str('支持的本案假设 H 编号，或新假设原文')),
      refutes: list(str('反驳的本案假设 H 编号，或新假设原文')),
      confidence: values('high', 'medium', 'low'),
    },
    ['origin', 'summary'],
  ),
)
const claim = { title: text, evidence: list(str('已有证据编号，如 E001')) }
const claims = list(obj(claim, ['title', 'evidence']))
const hypotheses = list(obj({ text, needs: str('可检验的判据或所需数据') }, ['text']))
const hypothesis_id = str('本案有效假设编号，如 H001')
const hypothesis_decisions = list(obj({
  id: hypothesis_id, status: values('confirmed', 'refuted', 'deferred', 'open'),
  evidence: strings, reason: str('说明取舍，冲突时引用并解释正反两侧证据'),
}, ['id', 'status', 'evidence', 'reason']))
const causal_chains = list(obj({
  hypothesis_id, scope: str('对齐的对象、时间窗与口径'), alternative: str('竞争解释及排除或保留理由'),
  links: list(obj({ from: text, to: text, mechanism: text, evidence: strings },
    ['from', 'to', 'mechanism', 'evidence'])),
}, ['hypothesis_id', 'scope', 'alternative', 'links']))
const caseNotes = obj({
  profile: obj({title:text,symptom:text,scope:text,impact:text,limit:text},['symptom','scope']),
  causes: list(obj({
    id:str('按 root_causes 原始顺序 R001 起，关联后再按影响排序'),
    label:text, severity:values('P0','P1','P2','P3'), reason:str('严重程度依据'),
    impact:text, causal_links:strings, additional_evidence:strings, solutions:strings,
    risk:text, verification:text,
    result:obj({status:values('待验证','有效','无效','已回滚'),action:text,conditions:text,
      before:text,after:text,evidence:strings},['status']),
  },['id','severity','reason','causal_links'])),
  retrospective:list(obj({kind:text,issue:text,impact:text,correction:text,prevention:text},
    ['kind','issue','correction','prevention'])),
  improvement_actions:strings,
  golden_path:list(obj({check:text,next:text,evidence:strings,pending:{type:'boolean'}},['check','next'])),
})
const tool = (op, description, properties = {}, required = []) => ({
  name: 'insight_' + op,
  description,
  inputSchema: obj(properties, required),
})
export const instructions =
  '你是芯探主专家。依次 analyze → plan → claim → 派发 claimed.job → 按需 heartbeat → 逐项 submit → 综合 review。遵循 expert_instructions 和 next。每项 Prof 专项新建独立子 Agent，仅传 assignment。租约留在主控，子 Agent 不得递归委派或写案例。仅分析授权数据，不外传原始数据。'
export const tools = [
  tool(
    'analyze',
    '分析昇腾故障、Prof、CPU、dump、iBMC 日志时首先调用。新建不传编号，续诊传编号和 revision。只传用户授权的输入。',
    {
      ...common,
      message: str('用户原话'),
      hypotheses,
      use_history: { type: 'boolean', description: '获准后检索本机已结案的 L2/L3 CASE，仅作排查参考，默认关闭' },
      data_paths: list(str('绝对路径')),
      replace_inputs: { type: 'boolean', description: '用给定路径替换整个输入列表，默认追加' },
      cancel_running: { type: 'boolean', description: '续诊时撤销运行中任务的租约，宿主负责停止旧执行器' },
      resolutions,
    },
    ['message'],
  ),
  tool('status', '恢复进度并回收超时租约，查看 running、ready、最新 revision 和报告。', { case_id }, ['case_id']),
  tool('list', '列出本机当前用户最近的 30 个案例。'),
  tool('skills', '列出技能。传 name 分页读取专业指令，下一页使用 next_offset，读到 null 为止。', {
    name: text,
    offset: { type: 'integer' },
  }),
  tool(
    'plan',
    '主专家选择 0~7 个任务。同一 Skill 可按输入或目标拆分，用不同 ref 表示。先 claim 后执行。generic 单独使用。只追问时传空任务列表。',
    {
      ...common,
      intent: text,
      hypotheses,
      rerun: { type: 'boolean' },
      max_parallel: { type: 'integer', description: '本轮并发上限 1~3，默认 3' },
      heavy_limit: { type: 'integer', description: '重型任务并发上限，默认 1，最多 max_parallel，同源重型任务互斥' },
      tasks: list(
        obj(
          {
            skill: text,
            hypothesis_id,
            recheck: str('针对该假设的复核问题，指定后强制重新取证'),
            history_case_id: str('从 history_matches 选取的参考案例，reason 说明适用范围与差异'),
            ref: str('本轮唯一任务别名，如 prof_A，最多 64 个字母、数字、点、横线或下划线'),
            timeout_seconds: { type: 'integer', description: '租约秒数 1~86400，默认 1800' },
            max_retries: { type: 'integer', description: '超时后最多重试 0~3 次，默认 1' },
            delegate: { type: 'boolean', description: '额外指定独立子 Agent，性能专项与识别到 Prof 的专业任务默认委派，false 不会关闭默认委派' },
            objective: text,
            reason: text,
            fit: values('high', 'medium', 'low'),
            depends_on: list(str('本轮其他任务的 ref 或无歧义的 Skill 名')),
            input_paths: list(str('已登记的完整输入路径')),
          },
          ['skill', 'objective', 'reason'],
        ),
      ),
    },
    [...required, 'tasks'],
  ),
  tool(
    'claim',
    '先用最新 revision 原子领取一个 ready 任务。仅成功后派发 claimed.job。保管 claimed.lease_id 供续期和提交，绝不转发给子 Agent。',
    { ...common, task_id: text, owner: str('领取者的唯一会话标识') },
    [...required, 'task_id', 'owner'],
  ),
  tool(
    'heartbeat',
    '持有效租约登记子 Agent 或为仍有进展的任务续期。返回 running 中的新到期时间。',
    { ...common, task_id: text, lease_id: text, agent_id: str('本次执行的子 Agent ID') },
    [...required, 'task_id', 'lease_id'],
  ),
  tool(
    'submit',
    '仅主专家提交已领取且租约有效的 running 任务。委派任务必填 execution，记录子 Agent ID 和主专家判断。无委派能力或权限时填回退原因。直接证据须附绝对路径、行号字符串及匹配摘录。',
    {
      ...common,
      task_id: text,
      lease_id: str('本次 claim 返回的 lease_id'),
      execution: obj({
        mode: values('subagent', 'host_fallback'),
        agent_id: str('本任务新建的宿主子 Agent 标识'),
        fallback_reason: str('宿主无法创建子 Agent 的具体原因'),
        assessment: str('主专家对专项结果、覆盖范围和反例的判断'),
      }, ['mode', 'assessment']),
      hypotheses,
      recommended_next_skills: list(obj({ name: text, reason: text, objective: text }, ['name','reason'])),
      status: values('completed', 'partial', 'failed', 'waiting_for_data'),
      findings: strings,
      limitations: strings,
      output_files: strings,
      evidence,
      missing_data,
    },
    [...required, 'task_id', 'lease_id', 'status'],
  ),
  tool(
    'review',
    '复核并生成报告与 CASE。conclude 时填写 case_notes，归并因果相同的根因，逐项给出评级依据、证据、方案、风险和验证。复盘工具与误判纠正，golden_path 仅列关键检查和分支，未验证标 pending。只有回验直接证据支持确认。dispatch 继续，ask_user 追问，pause 暂停。',
    {
      ...common,
      summary: text,
      action: values('conclude', 'dispatch', 'ask_user', 'pause'),
      case_notes: caseNotes,
      hypothesis_decisions,
      causal_chains,
      confirmed: claims,
      likely: claims,
      hypotheses: claims,
      excluded: claims,
      unknown: claims,
      root_causes: list(
        obj(
          {
            ...claim,
            hypothesis_id,
            confidence: values('confirmed', 'likely', 'hypothesis'),
            fix: text,
            risk: text,
            impact: text,
            verification: text,
          },
          ['title', 'evidence', 'confidence'],
        ),
      ),
      recommendations: strings,
      verification: strings,
      contradictions: list(
        obj(
          {
            description: text,
            between: strings,
            resolution: values('resolved', 'needs_review', 'unresolved'),
            evidence: strings,
            note: text,
          },
          ['description', 'resolution'],
        ),
      ),
      conflict_resolution: text,
      missing_data,
      resolutions,
    },
    [...required, 'action', 'summary'],
  ),
]
function validate(schema, x, key = '参数') {
  if (schema.type === 'object') {
    check(x && typeof x === 'object' && !Array.isArray(x), key + ' 应为对象')
    for (const k of schema.required) check(Object.hasOwn(x, k), key + ' 缺少 ' + k)
    for (const k of Object.keys(x)) {
      check(Object.hasOwn(schema.properties, k), key + ' 未知字段 ' + k)
      validate(schema.properties[k], x[k], key + '.' + k)
    }
  } else if (schema.type === 'array') {
    check(Array.isArray(x) && x.length <= 100, key + ' 需要数组（最多 100 项）')
    x.forEach((v, i) => validate(schema.items, v, key + '[' + i + ']'))
  } else if (schema.type === 'integer') check(Number.isSafeInteger(x), key + ' 应为整数')
  else {
    check(typeof x === schema.type, key + ' 应为 ' + schema.type)
    if (schema.enum) check(schema.enum.includes(x), key + ' 可选 ' + schema.enum.join(', '))
  }
}
export function validateCaseNotes(notes) {
  validate(caseNotes, notes, 'case_notes')
}
export function invoke(name, args = {}) {
  const t = tools.find((x) => x.name === name)
  check(t, '无此工具 ' + name)
  validate(t.inputSchema, args)
  return execute(name.slice('insight_'.length), args)
}
async function handle(r) {
  if (r.method === 'initialize') {
    const v = r.params?.protocolVersion
    return {
      protocolVersion: ['2024-11-05', '2025-03-26', '2025-06-18', '2025-11-25'].includes(v) ? v : '2025-11-25',
      capabilities: { tools: {} },
      serverInfo: { name: 'npuscout', version },
      instructions,
    }
  }
  if (r.method === 'ping') return {}
  if (r.method === 'tools/list') return { tools }
  if (r.method === 'tools/call') {
    try {
      const out = await invoke(r.params?.name, r.params?.arguments)
      return { content: [{ type: 'text', text: JSON.stringify(out) }] }
    } catch (err) {
      return { isError: true, content: [{ type: 'text', text: redact(err.message) }] }
    }
  }
  throw Object.assign(Error('Method not found'), { rpc: -32601 })
}

export async function serve() {
  const lines = createInterface({ input: process.stdin, crlfDelay: Infinity })
  for await (const line of lines) {
    if (!line.trim()) continue
    let r, out
    try {
      r = JSON.parse(line)
      if (!r || r.jsonrpc !== '2.0' || typeof r.method !== 'string')
        throw Object.assign(Error('Invalid request'), { rpc: -32600 })
      if (r.id === undefined) continue
      out = { result: await handle(r) }
    } catch (e) {
      out = { error: { code: e.rpc ?? (r ? -32603 : -32700), message: redact(e.message) } }
    }
    process.stdout.write(JSON.stringify({ jsonrpc: '2.0', id: r?.id ?? null, ...out }) + '\n')
  }
}

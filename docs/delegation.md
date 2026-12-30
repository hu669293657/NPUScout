# 1.4 主专家与 Prof 专项子 Agent

在支持子会话的宿主中，用户可以直接发出这样的请求。

> 用芯探分析 D:\Data\RunA 的 Prof。每个新专项单独创建一个子 Agent，请主专家核对时间窗、慢卡证据和反例，最后给出综合报告与 CASE。

主专家接收问题并提出可验证的假设。每项实际运行的 Prof 专项在自己的上下文中取证。一个比对任务的两份输入交给同一个新子 Agent。已完成且仍然有效的任务可复用，强制重做用 `rerun: true`，重做必须新开子会话。

## 在 MCP 或 CLI 宿主中使用

1. 主专家调用 `insight_analyze`，续诊先 `insight_status`。根据 `expert_instructions` 评估数据和候选原因。用 `insight_plan` 选择专项，指定目标、理由、依赖和本任务的最小输入范围。
2. 先按[调度协议](scheduler.md)调用 `insight_claim`。领取成功后查看 `claimed.job.execution_mode`。对每个 `subagent` 任务，通过宿主原生工具创建全新、无历史上下文的子会话，只传 `claimed.job.assignment`。记录宿主分配的 ID。子会话只读取当前 Skill、必要参考与输入，写入任务目录。如宿主支持按工具或目录授权，关闭子会话的案例写入、递归委派和非任务写权限。子 Agent 指令见 [subagent.md](../integration/insight-diagnosis/subagent.md)。
3. 主专家等待并核对返回的 task_id、结果状态、实际文件、Rank、单位、时间窗和反例。拒收串任务结果。专项只提供建议，不会自动追加任务。主专家逐个用最新 revision 和本次领取的 lease_id 调用 `insight_submit`。当 ready 仍有任务时继续，已有在途任务不能重复派发。
4. `reviewing` 阶段由主专家检查现有有效证据、反驳和缺失项。需要更多专项用 `insight_review(action=dispatch)`，收到用户补充时用原编号续诊。交付报告时说明已验证事实、影响、无法判断的原因、下一步与复测方法。诊断报告包含各任务执行方式和主专家判断，CASE 继续遵守 L1–L3 规则。

CLI 使用相同的协议，命令去掉 insight_ 前缀。通过 `node bin/npuscout.js schema` 获取参数定义。宿主可只接入 MCP，初始化指令和工具返回值已包含分工要求。

## 调度规则

| 工作项 | 执行方式 |
|---|---|
| cluster-analysis、cluster-compare、prof-compare、cpu-host-performance | 默认独立子 Agent |
| 其他专业 Skill 的选定输入含 profiling、gpu-trace、cluster-analysis-output 或 compare-result | 默认独立子 Agent |
| 宿主认为有必要单独分析的其他专业任务 | 规划该项时传 `delegate: true` |
| 其他普通任务与 generic | 主 Agent 本地执行。generic 不用于绕开 Prof 专项 |
| 宿主无子会话能力或权限 | 明示原因，权限允许时主控串行执行，否则记录失败或暂停 |

指定 `delegate: false` 不会关闭默认委派。输入路径未显式选择时沿用本案例全部已登记路径。为减少跨任务数据暴露，混合数据案例请尽量明确 `input_paths`。cluster-analysis 的脚本可能生成集群结果，使用任务目录下的真实副本，即使已指定 --output-dir 也要确认对原始输入只读。

## 数据协议

子 Agent 仅返回结构化结果，主专家负责补充 `case_id`、`revision`、`lease_id` 和 `execution`。原有普通任务无需 execution。以下为委派提交示意，使用前应替换为真实返回值，证据来自本任务的输入或输出目录。

```json
{
  "case_id": "CASE-20261229-0123456789",
  "revision": 4,
  "lease_id": "领取响应中的真实租约",
  "task_id": "T01",
  "status": "partial",
  "execution": {
    "mode": "subagent",
    "agent_id": "host-issued-id",
    "assessment": "样本仅覆盖一步，无法判定持续慢卡。"
  },
  "findings": ["仅有 step 2"],
  "limitations": ["缺少对齐的通信实例时间线"],
  "hypotheses": [{"text":"某个 Rank 可能晚到","needs":"同一通信实例的到达时间"}],
  "recommended_next_skills": [{"name":"cpu-host-performance","reason":"如存在 Host 轨迹，核对下发延迟"}],
  "missing_data": [{"name":"通信实例明细","reason":"核对各卡到达时间","priority":"P0"}]
}
```

回退时 execution 改为 `{"mode":"host_fallback","fallback_reason":"当前宿主没有子会话 API","assessment":"明确当前证据能够支持的范围"}`。不填 agent_id。不得伪造子会话。子 Agent 等待失败时仍保留其真实 ID 和失败原因，不得静默重跑。

## 可编程宿主

[core/host.js](../core/host.js) 提供并行执行、串行写入的适配函数。已经具备原生委派能力的 JS 宿主可以注入下列回调。普通 MCP 客户端直接遵循上文流程即可，无需再启动一个调度循环。

```js
import { invoke } from './core/protocol.js'
import { runDiagnosis } from './core/host.js'

export async function diagnose(request, lead, runtime) {
  const state = await invoke('insight_analyze', request)
  return runDiagnosis(state, {
    plan: state => lead.plan(state),
    spawnAgent: (assignment, controls) => runtime.createIsolatedAgent(assignment, controls),
    executeLocal: (job, controls) => runtime.executeLocal(job, controls),
    assess: (job, result, state) => lead.assess(job, result, state),
    review: state => lead.review(state),
  })
}
```

- `lead` 和 `runtime` 由接入方提供。plan 和 review 返回对应 MCP 工具参数，案例编号与修订号由适配器填写。assess 检查并可修正待提交字段，返回非空判断文本。需要拒收时抛错，未通过的结果不会写入。
- spawnAgent 每次返回全新 `{ id, wait }`。wait() 返回解析后的专项结果对象。子任务无法通过返回值注入案例编号、写入动作或执行身份。未提供 spawnAgent 时，只有显式传入 fallbackReason 和 executeLocal 才可回退。
- 每个宿主可设置唯一 `owner`。适配器可同时持有多个已领取的任务。`controls.signal` 传递停止请求，`controls.heartbeat()` 由宿主在有进展时调用。`wait(controls)` 返回结构化结果，可提供 `cancel()` 取消超时子会话。不要把 controls 交给模型。
- 若其他主控持有全部在途任务，适配器返回 analyzing 及 running 列表。创建失败、错号或拒收后应检查状态，未完成的租约将在到期后回收。单一主专家负责规划和最终复核。MCP 无法独立认证宿主身份或强行终止外部进程。

## 验证

`node --test test/dispatch.test.js` 检查 MCP 与 CLI、任务隔离、主专家复核、跨轮复用、依赖阻塞和回退。自动化测试使用模拟宿主。验证真实委派时，还应在宿主中核对子会话 ID、任务目录及最终报告中的主专家复核。安装器的 --verify 仍使用合成日志演示，只验证本地服务。

# NPUScout 1.4 调度与迁移指南

主专家可以把同一种 Skill 分派给多份 Prof。每次执行先由主控领取任务，再创建子 Agent。主控持有租约，子 Agent 只接收任务说明。引擎按案例保存在途状态，重启后仍能从同一个 INSIGHT_HOME 恢复。

## 从 1.3 升级

- 七个 Skill 保持不变。MCP 新增 `insight_claim` 和 `insight_heartbeat`，共九个工具。CLI 使用 `claim`、`heartbeat`，参数格式与 MCP 相同。
- **所有任务的 submit 都必须带当前 lease_id**，包括普通任务和 generic。ready 只是候选清单。原来从 ready 读取的执行指令、输出路径改从 `claimed.job` 读取。宿主适配器和合成演示已更新。
- 旧版未完成案例先 status。如果返回版本变化提示，带原编号与最新 revision 重新 analyze、plan。原报告保留。避免同时用新旧协议推进同一案例。

## 示例：两份 Prof 分别分析，再执行对比

先 analyze 登记两个独立目录。计划中的路径使用 analyze 返回的完整路径。以下示例允许两个重型任务并发，实际应根据可用内存、磁盘与 CPU 选择上限。

```json
{
  "case_id": "CASE-20261230-0123456789",
  "revision": 1,
  "max_parallel": 3,
  "heavy_limit": 2,
  "tasks": [
    {"ref":"A","skill":"cluster-analysis","input_paths":["D:\\Prof\\RunA"],"objective":"分析各卡耗时","reason":"建立基线","timeout_seconds":1800,"max_retries":1},
    {"ref":"B","skill":"cluster-analysis","input_paths":["D:\\Prof\\RunB"],"objective":"分析各卡耗时","reason":"检查新版本"},
    {"ref":"AB","skill":"cluster-compare","depends_on":["A","B"],"input_paths":["D:\\Prof\\RunA","D:\\Prof\\RunB"],"objective":"比对同负载下的性能差异","reason":"逐侧核对后比较"}
  ]
}
```

```mermaid
flowchart LR
  P[plan] --> A[领取 A]
  P --> B[领取 B]
  A --> X[独立子 Agent 分析 RunA]
  B --> Y[独立子 Agent 分析 RunB]
  X --> S[主专家分别复核与提交]
  Y --> S
  S -->|两项均可用| C[领取 AB 并对比]
  C --> R[主专家综合复核与报告]
```

- `ref` 在本轮内唯一，支持 1 到 64 个字母、数字、点、横线或下划线。未填写时自动生成。同一 Skill 多次出现时请显式命名并按 ref 引用。无歧义时仍能用 Skill 名引用。T01 等全案任务编号以工具响应为准，顺序可能受 fit 和复用影响。
- 同一 Skill 的多项任务应有不同目标或输入。完全重复、自身依赖、歧义和依赖环会被拒绝。依赖只约束启动时机，不会将上游的整个输出目录授权给下游。主专家负责整合跨任务证据。
- 同一轮 0 到 7 个任务。默认每案最多同时运行 3 项，其中 1 项重型。max_parallel 可为 1 到 3，heavy_limit 可为 1 到 max_parallel。作用于相同或父子输入目录的重型任务仍串行。上限按单案计算，不限制其他独立案例。

## 领取、登记会话和提交

1. 从 ready 选择一项。调用 `insight_claim`，提交 case_id、最新 revision、task_id 和主控会话标识 owner。只有数据库写入成功的调用才能获得本次租约和任务包。若领取失败，刷新 status，不启动该任务。
2. 单独保存 `claimed.lease_id`。读取 `claimed.job`，若 execution_mode 为 subagent，只向新子会话传递 assignment。不要发送租约或完整案例。每次领取都有新的 output_dir。
3. 用 `insight_heartbeat` 传 case_id、最新 revision、task_id、lease_id 和可选 agent_id。首次可绑定子 Agent，后续不能更换。同一案例中不同尝试不能重复绑定同一 ID。任务持续取得进展时在到期前续期。到期时间看 running[].expires_at。
4. 主专家复核结果，用最新 revision 和对应的 lease_id 调用 `insight_submit`。委派任务继续填写 execution，含 mode、agent_id 和 assessment。结果可乱序返回，写入按修订号串行处理。多个主控争写时先刷新 status，再确认该任务仍属当前尝试。只重试明确失败的写入，切勿因此重启仍在运行的任务。
5. 已完成或部分完成的前置任务会放行下游。失败、等待补数、超时耗尽或取消会跳过受影响的下游。没有 ready 但仍有 running 时继续等待。待状态变为 reviewing，由主专家执行 review。

## 超时、重试和取消

| 情况 | 行为 |
|---|---|
| 任务没有进度 | timeout_seconds 默认 1800，范围 1 到 86400 秒。每次有效心跳从当前时间续一个完整周期 |
| 到期后仍可重试 | max_retries 默认 1，范围 0 到 3。任务保留原 ID，退回 pending。重新领取生成新租约和独立输出目录，原目录保留 |
| 超出重试上限 | 进入 timeout，取消受阻下游。普通 failed 不会触发自动重试 |
| 旧结果迟到 | 即使拿到最新 revision，旧的 lease_id 也无法续期或提交 |
| 主控退出或遗失租约 | 用 status 查看在途任务。未到期的租约不可从 status 找回，到期后重新领取 |
| 需要终止整轮 | 主控先停止外部执行器，再用 analyze 传 cancel_running=true，撤销本轮运行中的租约并回到 planning |
| 查看执行记录 | running 列出当前 owner、agent_id、attempt、起止信息。tasks[].history 和诊断报告记录每次尝试的结果。时间窗重叠表示同时在途，包含等待与主控复核时间 |

本地 MCP 和 CLI 在访问该案例时检查过期租约，status 因回收可能增加 revision。list 只返回保存时的摘要。没有常驻后台执行器，宿主退出后不会自动创建新的子会话。过期结果不能写入案例，但引擎无法强行结束外部进程。

## JavaScript 宿主

core/host.js 的 runDiagnosis 并行调度原生子会话，按空位启动新任务，写操作串行。普通本地任务和回退在该适配器中串行执行。宿主通过 controls.heartbeat() 报告真实进展，超时会收到 controls.signal 的停止请求，适配器还会尝试调用返回句柄的 cancel()。宿主不响应停止请求时，旧进程仍可能占用资源。

主专家承担最终 review。子 Agent 身份由宿主上报。MCP 限制重复绑定、租约和产物路径，操作系统权限与子会话隔离仍由宿主提供。调用示例见项目中的 docs/delegation.md。

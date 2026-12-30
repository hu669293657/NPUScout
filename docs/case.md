# 根因 CASE 填写与历史重生成

## 新案例

在 `insight_review` 提交 `root_causes` 和同级的 `case_notes`。先将同一原因的多个症状归并，避免将同一损失多次计入。每个根因提供 title、confidence、evidence、impact、fix、risk、verification。按提交顺序分配 R001、R002 等编号，之后按 P0 到 P3 展示，同级保留提交顺序。缺少评级的放在最后。

P0 表示中断、错误结果或严重损失。P1 表示显著退化，P2 表示局部损失，P3 表示轻微影响。评级须说明依据。可信度由根因原始证据决定。历史补充不改变可信度。

以下对象可作为 case_notes，也可另存为 notes.json。示例假定已有根因 R001 和直接证据 E001。

```json
{
  "profile": {
    "title": "集合通信等待排查",
    "symptom": "多卡通信等待明显增加",
    "scope": "同一通信组的同一采集窗口",
    "limit": "尚未取得对端调度轨迹"
  },
  "causes": [{
    "id": "R001", "severity": "P1", "reason": "整组同步变慢",
    "causal_links": ["某进程可能迟到", "其他进程等待"],
    "solutions": ["若确认调度争用，隔离争用线程并复测"],
    "risk": "指标退化时恢复原线程布局",
    "verification": "保持负载一致，比较到达差和业务延迟"
  }],
  "retrospective": [{
    "kind": "分析", "issue": "把等待方当成迟到方",
    "impact": "排查方向偏离", "correction": "改查同一通信实例的开始时间",
    "prevention": "对齐进程和通信实例再归因"
  }],
  "improvement_actions": ["增加等待方与迟到方不同的测试"],
  "golden_path": [
    {"check":"分解等待时间","evidence":["E001"],"next":"比较同一实例的开始时刻"},
    {"check":"同负载对照复测","pending":true,"next":"验证改善或回滚"}
  ]
}
```

causes 可补充 label、impact、additional_evidence。仅记录本案未过期的证据编号。复盘需说明实际遇到的问题、修正和预防，无异常时如实写明复核结果。路径只写观察、判据和下一分支，未做的检查标 pending。指标准入使用 insight_submit.evidence 中的 metric_name、metric_value、metric_unit 三个字符串。

## 判定与复测

- L1 为诊断记录。旧调用缺项、候选根因或未结案均可生成，检查 quality_gaps、confidence 和 diagnosis_status。
- L2 要求分析结束，根因全部已确认、具备直接证据，并通过评级、因果、措施、风险、复盘和路径检查。
- L3 另要求每个原因都验证有效，路径无未验证项。在 causes 对应项附 result，填写 status（待验证、有效、无效、已回滚）、action、conditions、before、after、evidence。后三种状态须引用至少一个独立于本根因原有证据编号的直接复测证据。不同编号不保证实验独立，复核人须检查负载、采集口径与实际因果。
- 如需新增证据，用原编号续诊并正常提交复测数据。资料变化导致旧证据失效时，重新取证。

## 历史记录

```powershell
node bin/npuscout.js case CASE-完整编号
node bin/npuscout.js case CASE-完整编号 notes.json
```

使用与原案例相同的 INSIGHT_HOME。命令只读 SQLite，另存到 cases 下该编号的 knowledge 独立目录。传入的文件替代本次导出使用的完整 notes，原记录与旧报告保持不变。命令按历史证据快照导出，不会重新执行专项脚本或检查原始文件变化。报告可能包含现场摘录和文件名，共享前需复核脱敏。

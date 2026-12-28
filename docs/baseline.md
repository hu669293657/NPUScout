# 验证记录 · Insight Local 1.0.0

验证平台为 Windows，Node.js 24.19.0，Python 3.14.7。工具和测试均使用隔离的本地案例目录。未接入额外推理 API，未修改用户现有的客户端配置或 DSH 原项目。

## 一次跨客户端续诊

使用同一套 stdio 服务命令及案例目录，依次关闭并重新启动连接。样本为 examples/plog 中的两行模拟日志。调用参数由测试脚本提供。

| 接入端 | 实测操作 | 结果 |
|---|---|---|
| Trae CN 3.4.28 随附的 @byted/modelcontextprotocol-client | 查询工具和专业 Skill，调用 analyze | 版本 1，等待规划 |
| DSH 0.2.1-rc.5 随附的 @modelcontextprotocol/client 2.2.0 | 恢复案例并规划 issue-analyzer | 版本 2，等待专项结果 |
| WorkBuddyAI 5.5.2.0 安装目录附带的 MCP SDK 1.29.0 | 恢复同一案例，提交第 2 行日志 | 版本 3，回验为文件证据 |
| Codex CLI 0.161.0 的 app-server | 列出 7 个工具，恢复案例并复核，检查 HTML 落盘 | 版本 4，完成 |

本次测试的案例编号为 CASE-20261218-b314f8ce42。该案例位于隔离测试库，未注入用户库。WorkBuddy 的 SDK 从其附带的文档引擎目录复制到测试目录，单独补齐其运行依赖。这不能证明 WorkBuddy 前端使用了相同版本。DSH 的 headless 及 web profile 通过配置组合检查。现有 web profile 另有无关的 dsh-context 0.30.0 与 DSH 版本不兼容提示，DSH 自行跳过了该插件。

本次验证覆盖协议、状态延续、数据处理和报告。没有启动四个图形界面分别进行真实模型自然语言测试，没有验证每个客户端的本地权限策略或原生多 Agent 并行，没有用生产日志验证诊断准确率。

## 可重复测试

- 在项目目录运行 `node --test "test/*.test.js"`。共 31 项通过，覆盖指令解析、输入识别、计划依赖、七个 Skill 任务分配、跨进程续诊、过期写入、错误证据、升级失效、循环上限、MCP 交互及报告转义。
- 运行 `node scripts/demo.js`。实际调用 issue-analyzer 的 log_analyzer.py，从模拟日志找到第 2 行的 HCCL timeout，回验 E001 后生成三种格式的阶段报告。输出中带有可供其他客户端继续的案例编号。
- 另在 cluster-analysis 下运行 test_db_support.py 和 test_report_charts.py，在 cpu-host-performance 下运行 test_collection_integrity.py，分别通过 8、2、17 项测试。可从对应 Skill 的根目录执行 `python -B -X utf8 -m unittest discover -s tests -p "test_db_support.py"`，替换末尾文件名即可。
- 在每个 Skill 目录下用 Python 加下列入口及 `--help`，均正常退出。帮助命令仅验证入口能够启动。

| Skill | 已验证入口 |
|---|---|
| ascend-dump-analyzer | references/check_compatibility.py |
| cluster-analysis | scripts/run_workflow.py |
| cluster-compare | scripts/cluster_data_extractor.py |
| cpu-host-performance | -m analyzer |
| ibmc-analyzer | scripts/parse_bmc_collect.py |
| issue-analyzer | scripts/log_analyzer.py |
| prof-compare | scripts/run_compare.py |

## 部署后的简短验收

每个客户端先列出七个工具。用一端分析示例日志，再从另一端调用 insight_status 检查能否看到同一编号及证据。若找不到，检查启动参数里的 INSIGHT_HOME 与系统用户是否一致。若能发现工具但无法跑专项，先检查终端和目录授权、Python 解释器及专项依赖。

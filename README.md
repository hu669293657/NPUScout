# 芯探 NPUScout

**昇腾训练与推理故障排查、性能分析和跨客户端续诊**

1.5.0 新增[专家复核与历史 CASE 参考](docs/expert.md)。主专家跟踪假设和反例，按问题派发复核任务，逐段核对跨专项因果链。经授权可检索本机已有的 L2/L3 案例。运行 `npm run demo:expert` 可离线查看两轮合成诊断。

沿用[多 Agent 调度](docs/scheduler.md)，支持同 Skill 多任务、原子领取、运行状态查询和超时恢复。详见[主专家与专项子 Agent](docs/delegation.md)。主 Agent 提出假设，每个新 Prof 专项由独立子 Agent 取证，主专家核对结果并综合出报告。宿主负责实际创建子会话，无委派能力时明确记录回退原因。

把一份训练日志交给你熟悉的 AI 助手，从异常行追到证据，再用案例编号继续分析。通过本地 MCP 或命令行使用，复用宿主模型，无需另外配置模型 API。

## 把 ZIP 交给 Agent 安装

将 ZIP 拖入能访问本机文件和终端的 Agent，发送下面这句话。

> 请帮我安装这个：NPUScout-1.5.0.zip

也可以把文件名换成本机完整路径。**执行安装的 Agent 请先读 [AGENTS.md](AGENTS.md)**。若附件无法读取，先将 ZIP 解压并提供目录。安装器会复制到固定目录、检查依赖并启动 MCP 自检。客户端首次信任和旧版本迁移可能需要确认。WorkBuddy 若列表为空，请按[客户端说明](docs/clients.md)重新保存配置。

## 更新已安装的插件

> 请用 https://github.com/hu669293657/NPUScout 更新当前客户端的 NPUScout，保留我的配置和案例。

在 1.2.0 起的项目或安装目录中执行。以 Codex 为例，`node update.js --check` 检查官方仓库，`node update.js --codex` 下载并切换版本，`node update.js --rollback --codex` 回到上一版本。已有新版源码时直接用 `node install.js --upgrade --codex`。首次安装命令保持不变。其他客户端及备份位置见[自动更新和回滚](INSTALL.md#自动更新和回滚)。

## 自己先试一遍

准备 Node.js 24+ 和 Python 3（推荐 3.11+）。Windows 双击 `start.cmd` 选 2，或在解压目录执行以下命令。

```sh
node install.js --verify
```

打开输出中 demo.html 指向的报告。演示使用合成数据和预设分析步骤，实际调用 Python 提取和验证日志。无需真实设备或模型。可直接查看[脱敏报告样本](docs/example.html)。

| 证据 | 位置 | 已确认事实 | 尚待核实 |
|---|---|---|---|
| E001 | device-3.log 第 2 行 | rank 3 在 10:00:03 报 HCCL 超时 | 其他 rank 是否更早异常 |

## 七种分析能力

| 场景 | 技能 |
|---|---|
| 训练报错、通信超时、设备日志 | issue-analyzer |
| 环境快照和版本配套 | ascend-dump-analyzer |
| 多卡性能与慢卡定位 | cluster-analysis |
| 两次集群性能比对 | cluster-compare |
| 两份单卡 Prof 比对 | prof-compare |
| CPU、Host 和亲和性 | cpu-host-performance |
| iBMC 带外硬件日志 | ibmc-analyzer |

## 从示例到实际诊断

[安装与升级](INSTALL.md) · [Codex、Trae、WorkBuddy、DSH 接入](docs/clients.md) · [完整工作流与命令](GUIDE.md) · [测试](TESTING.md) · [English](README_EN.md)

宿主读取授权数据、执行脚本并负责推理。芯探检查输入、调度任务、核对证据和保存 SQLite 案例，输出 HTML、Markdown、JSON。真实诊断需要能执行本地工具的客户端。使用云模型时部分内容可能离开本机，请先阅读[数据与权限说明](SECURITY.md)。

**分发状态**　1.5.0 本地候选版，沿用私有分发设置。公开发布前需核实[来源与授权](THIRD_PARTY_NOTICES.md)。

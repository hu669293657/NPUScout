# 芯探 NPUScout 1.5.0

把七个专业 Skill 和案例库放在本机，让 Codex、DSH、Trae、WorkBuddy 使用各自的模型。项目没有模型密钥配置，不向模型 API 发起请求，也不依赖 DSH。宿主处理推理、读文件和执行脚本，本机程序负责检查输入、给出可执行任务、记录证据、校验状态并生成报告。

## 专家复核

主专家用 H 编号跟踪假设，按 `review_queue` 调度复核。诊断报告和 CASE 均保留裁决、反例、复核、跨专项因果链及历史参考依据。使用本机历史库需授权并显式开启 `use_history`。查看[协议与演示](docs/expert.md)。

## 根因 CASE

每次复核在原始诊断报告旁另存 `case.html`、`case.md`、`case.json`，通过 `case_files` 读取。诊断报告保留分析过程，CASE 优先展示影响最大的根因，最后保留工具复盘、判断纠正和最短诊断路径。详见 [填写与历史重生成](docs/case.md)。

## 首次接入

1. 将完整项目放在固定位置。准备 Node.js 24 和 Python 3。引擎使用 Node 内置 SQLite，无需 npm install。不同专项仍有各自的系统、权限和软件依赖。
2. 手动接入可在 Windows 双击 `prepare.cmd`，或在项目目录依次运行下面两条命令。只会检查环境并生成当前机器的配置文件，不修改客户端设置。目录或解释器路径改变后重新生成。
3. 按下表将配置**合并**到对应客户端，保留其他 MCP 服务。重新连接后，让 Agent 列出芯探的七个专业 Skill。

```powershell
node bin/insight.js doctor
node bin/insight.js config
```

| 客户端 | 使用 integration/local 中的配置 |
|---|---|
| [Codex](https://developers.openai.com/codex/mcp/) | 将 codex.toml 两个配置段合入用户的 ~/.codex/config.toml。已存在同名段时更新它，避免重复。用 codex mcp get npuscout 检查 |
| [DSH](https://github.com/deepseek-ai/deepseek-harness/blob/master/packages/mcp/mcp-client/README.md) | 在芯探目录执行 `dsh web --patch .\integration\local\dsh.patch.yml`，或将 web 换成 tui。使用 DSH 自带的 MCP 客户端。建议选未启用旧芯探插件的 profile，避免旧提示抢先触发 |
| [Trae CN](https://docs.trae.cn/ide_add-mcp-servers) | 设置 → MCP → 本地 → 手动添加或原始配置 JSON。合入 trae-workbuddy.json 中的 npuscout 服务，并在当前 Agent 启用 |
| [WorkBuddy](https://www.codebuddy.cn/docs/workbuddy/From-Beginner-to-Expert-Guide/Function-Description/MCP-Guide) | 在 MCP 管理或连接器的自定义 MCP 入口添加本地 stdio 服务，使用 trae-workbuddy.json。若表单只接受单项配置，填写 npuscout 内的 command、args 和 env |

MCP 自带工具描述。支持 Agent Skills 的客户端还可以选装 `integration/insight-diagnosis/` 作为自然语言触发提示。专业 Skill 由本项目统一分发。普通 MCP 客户端只需能调用工具和使用本地文件、终端。只读聊天界面无法替你执行 Python。

## 立即体验

让接入后的 Agent 执行以下请求，把示例路径换成实际目录。完全离线环境还需要宿主模型本身支持离线推理。宿主若调用云模型，发给它的工具结果可能离开本机。敏感日志应使用已批准的环境。

> 用芯探排查训练中断。日志目录是 D:\npuscout\examples\plog。请调用专业脚本核实超时，给出案例编号、证据位置和报告。如果证据不足，请说明还需哪些数据。

换到另一个客户端后继续：

> 用芯探查看案例 CASE-实际编号。对端日志无法提供，请记录这一点，保留已经核实的事实，列出尚不能判断的原因。

也可直接运行合成数据演示。它通过五次独立 CLI 调用和真实的日志提取脚本生成 HTML、Markdown、JSON，停在等待补充数据阶段。演示的路由与复核为预设示例，不调用模型。

```powershell
node scripts/demo.js
node bin/insight.js list
node bin/insight.js status CASE-实际编号
node --test "test/*.test.js"
```

## 工作流与职责

详见[主专家与专项子 Agent](docs/delegation.md)。1.4 提供九个 MCP 工具和七个专业 Skill。所有任务必须先领取，再运行，最后用本次租约提交。详见[任务领取、并发与超时恢复](docs/scheduler.md)。

| 阶段 | 宿主的工作 | 引擎的工作 |
|---|---|---|
| insight_analyze | 传原话、数据路径或补充信息 | 识别数据、计算指纹、建立或恢复案例 |
| insight_plan | 依据业务和 Skill 说明选择任务及依赖 | 按任务 ref 解析依赖，默认最多三个并发任务，其中一个重型 |
| insight_claim | 领取一个就绪任务，保管 lease_id | 原子登记 owner，返回独立任务目录及 claimed.job |
| insight_heartbeat | 绑定子会话，有进展时续期 | 核对租约、刷新到期时间 |
| insight_submit | 主专家复核子 Agent 的结构化结果后，串行提交执行记录、发现、证据和限制 | 核对来源、编号去重、登记缺失数据并放行后续任务 |
| insight_review | 复核分歧、因果链、结论等级、下一步 | 校验证据编号和结论，生成版本化报告，控制暂停、追问或下一轮 |
| insight_status / insight_list / insight_skills | 查询、恢复或查看专业指令 | 返回案例、可执行步骤或分段 Skill 内容 |

宿主可并行执行已领取的独立任务。结果由主控逐个提交，每次使用最新 revision。同一案例并发更新时旧版本提交会被拒绝，调用 status 刷新。任务无人执行时不会在后台自动运行。不同宿主的原生子 Agent、权限和推理结果可能不同。

所有工具也有 CLI 入口，去掉 insight_ 前缀即可。用 `node bin/insight.js schema` 查看字段。参数接受 UTF-8 的 `@request.json` 或以 `-` 从标准输入读 JSON。Windows 可用 `.\insight.cmd` 代替 `node bin/insight.js`。

## 数据、升级与边界

- Windows 默认数据目录为 `%LOCALAPPDATA%\InsightLocal`，其他平台采用 XDG_DATA_HOME 或 ~/.local/share 下的 InsightLocal。数据库 insight.db 存放进度，cases 子目录存放专项文件与报告。不要让输入目录包含案例库。使用相同 INSIGHT_HOME 才能跨端续诊。旧版 DSH 案例库不自动导入。
- 可先设置环境变量 INSIGHT_HOME、INSIGHT_PYTHON、INSIGHT_INPUT_ROOTS 再运行 config。输入根目录用系统路径分隔符分开，Windows 为分号。未设置时只应传入用户授权的路径。该限制只适用于引擎，不替代宿主的沙箱和授权。服务面向同一可信操作系统用户，连接它的客户端可以查看该用户的案例与报告。
- 输入按文件或目录指纹检查。目录超过六万个文件或深度上限会提示截断并禁用该轮复用。大文件采用部分采样。直接证据需要授权文件的绝对路径、行号和摘录。仅回验前 64 MiB 内的 UTF-8 文本，超长单行、压缩包和二进制数据建议先生成小型文本证据文件。程序只能核对摘录存在，无法判断因果关系。用户原始数据只读，需生成中间文件时使用任务目录中的副本。
- 目录摘要涵盖 Skill 的脚本、模板和参考文件。新版本保持启动路径、工具名与参数兼容时，关闭旧服务，备份安装目录及案例库，替换程序目录，重连各客户端即可。每台机器升级一次。改变安装路径时需更新接入配置。旧案例遇到数据或分析版本变化会要求重新规划，既有报告保留。单次连续规划最多五轮，连续两轮没有新证据后暂停。
- 引擎没有第三方 npm 依赖。部分 Prof 比对依赖已安装的 msprof-analyze 或现成结果。离线版已关闭单卡比对的自动安装逻辑。生产采集、系统调优、联网和安装依赖均不自动授权。数据库、原始分析输出、报告仍可能含敏感数据，请按原始日志等级保护。
- 本项目基于用户提供的 dsh-plugin-insight-agent 1.1.0 提取。保留原项目的私有分发属性。源码与测试随包交付，原插件未改动。验证范围见 [测试记录](TESTING.md)。

# NPUScout · 一句话安装与更新

## Prof 专项诊断

用户要求用本项目分析 Prof 时，遵循 [主控工作流](integration/insight-diagnosis/SKILL.md)。使用此工作区版本可通过 `node bin/npuscout.js` 调用。主 Agent 负责规划、复核和最终报告。先调用 insight_claim 领取任务。仅对成功领取的 Prof 专项使用宿主原生能力创建独立子 Agent，只传 claimed.job.assignment。租约由主控保管，续期用 insight_heartbeat。受委派的子 Agent 只执行本任务，不再委派或调用案例写工具。安装、更新及自检不触发专项委派。

## 已安装版本的更新

仅当用户要求更新、检查更新或回滚时使用本节。在有 update.js 的项目或已安装目录执行。只操作用户指定或当前客户端，并显式带上下表的客户端参数。无法确定客户端时先确认，不要默认修改其他客户端。

- 用户给出官方 GitHub 地址并要求更新时，执行 `node update.js --github https://github.com/hu669293657/NPUScout --codex`，按实际客户端替换 --codex。仅检查时加 --check。不要把其他仓库地址替换成官方地址。
- 用户要求从本地新版升级时，执行 `node install.js --upgrade --codex --verify`。回滚使用 `node update.js --rollback --codex`。不要删除旧目录或覆盖历史案例。
- 报告 status、current_version、target_version、commit（如有）、backup 和 data_backup。仅切换成功后按下文验证当前客户端连接。若失败，保留原配置并报告错误。不要通过删除原服务绕过保护。

## 首次安装

当用户明确要求安装这个 ZIP 时，在当前客户端执行以下流程。只操作当前用户、本机和当前客户端。不要下载别的同名包。

1. 检查 ZIP 路径安全，解压到新目录。以包含本文件及 install.js 的目录为工作目录。保留原 ZIP、解压目录和所有备份，不要执行批量删除或清理临时目录。
2. 从下表选一条命令。不要执行 npm install。安装器自行查找 Python，Windows 上如客户端内置 Node 22，会先找系统已装的 Node 24+。不要仅根据终端的 python 或 node 命令判断缺依赖。需要时通过 INSIGHT_PYTHON 和 NPUSCOUT_NODE 指定本机已有的可执行文件。
3. 只读安装结果 JSON。不要打印客户端完整配置、环境变量或密钥。不要运行安装包中的开发测试、生产采集或系统调优。无需调用其他模型或再启动一个 Agent。

| 当前客户端 | 命令 |
|---|---|
| DSH 桌面版（DeepSeek Harness） | `node install.js --dsh desktop --verify` |
| DSH 命令行或 Web | 仅对实际使用的 profile 运行 `node install.js --dsh headless --verify` 或 `node install.js --dsh web --verify` |
| Codex | `node install.js --codex --verify` |
| Windows Trae CN，已有用户 MCP 配置 | `node install.js --trae --verify` |
| WorkBuddy，使用标准用户配置 | `node install.js --workbuddy --verify` |
| 已确认配置路径的标准 mcpServers JSON 客户端 | `node install.js --json-config "绝对路径" --verify` |
| 无法识别 | `node install.js --verify`，再按 docs/clients.md 接入 |

若演示受输入白名单限制，保留限制，去掉 --verify 完成接入并报告演示受限。已有 insight 是独立旧服务，保留它，只添加 npuscout。不要覆盖不同的同名 npuscout。没有文件写权限时提供 config_dir 中的手动合并步骤，不能凭猜测改写其他目录或内部数据库。

验证结果分开报告。local_mcp=true 表示程序已自行启动并调用工具。client=written 或 unchanged 表示已写入或复用配置。demo 仅是合成样本报告。刷新工具列表，如果当前客户端能看到 npuscout 服务，实际调用其 insight_skills，核对 7 项。不要误用旧 insight 服务。未发现工具时说明需要重开会话或在客户端启用，不能宣称已连接。不要强制重启。向用户给出 install_dir、备份位置、验证情况和必要下一步。

务必按安装结果 next 提示完成检查。client_verified=false 表示安装器未验证宿主会话。WorkBuddy 若显示“暂无 MCP 服务器”，但编辑器已经有 npuscout，只需在客户端中重新保存配置，不要再次添加。首次信任需由用户确认。如自定义模型报 404，须先切换到可用模型，该故障发生在安装器执行之前。

DSH 请使用内置 MCP 客户端。本包不需要 dsh plugin add。不要卸载旧智析插件、修改模型或其他 profile，避免同时使用启动参数 --patch 和持久化配置。仅将 mcp__npuscout__insight_skills 的真实返回作为新服务已连接的证据。特殊 profile 不支持自动合并时，按 docs/clients.md 临时加载。

# 安装芯探 NPUScout

**给 AI 助手**　请先读 [AGENTS.md](AGENTS.md)，再执行安装并验证当前客户端。

**给用户**　把未解压的 ZIP 拖给能操作本机的 Agent，发送“请帮我安装这个”。如果它没有识别附件，请提供本机 ZIP 的绝对路径，并提示它读取包内 AGENTS.md。

## 手动安装

安装 Node.js 24+ 和 Python 3（建议 3.11+）。解压后在有 install.js 的目录运行以下命令，每种方式任选其一。

| 目的 | 命令 |
|---|---|
| 安装、自检、生成接入配置 | `node install.js` |
| 同时生成演示报告 | `node install.js --verify` |
| DSH 桌面版 | `node install.js --dsh desktop --verify` |
| 同时接入当前用户的 Codex | `node install.js --codex` |
| Windows Trae CN，已有用户 MCP 配置 | `node install.js --trae --verify` |
| WorkBuddy 用户级接入 | `node install.js --workbuddy --verify` |
| 同时合并到已经确认的标准 MCP JSON 文件 | `node install.js --json-config "绝对路径"` |

所有客户端选项均可追加 `--verify`。Windows 自带的 Node 版本较低时，安装器尝试使用系统 Node 24+，可通过 NPUSCOUT_NODE 指定路径。已有 insight 会保留，注意选择新服务 npuscout。

Windows 也可双击 start.cmd。Linux 可执行 `sh start.sh`。参数可传给 start.sh。使用 [客户端接入指南](docs/clients.md) 完成注册。无需管理员权限或 npm install。

## 位置和升级

默认安装到 Windows 的 %LOCALAPPDATA%/NPUScout/app 或其他平台的 ~/.local/share/NPUScout/app。可用 NPUSCOUT_INSTALL_DIR 自定义应用根目录。子目录由版本和内容摘要确定。重复安装相同文件会复用目录，手工修改不会被静默覆盖。安装后可移除临时解压目录。

## 自动更新和回滚

在含 `update.js` 的源码目录、解压目录或已安装目录运行。首次从旧版本升级，请使用新版工具。可以直接告诉本机助手“请用 https://github.com/hu669293657/NPUScout 更新当前客户端的 NPUScout，保留案例和配置”。

```powershell
node update.js --check --codex
node update.js --github https://github.com/hu669293657/NPUScout --codex
node install.js --upgrade --codex --verify
node update.js --rollback --codex
```

四条命令分别用于检查、从 GitHub 更新、从本地更新、回滚，按需选择一条。省略客户端时默认 Codex。可将 `--codex` 换成上表中的单个客户端参数，包括 `--dsh desktop` 或 `--json-config "绝对路径"`。自定义安装根目录时继续设置原来的 NPUSCOUT_INSTALL_DIR。

- GitHub 模式需要 Git，默认读取上述仓库默认分支的最新提交，只接受该仓库的 HTTPS 地址。检查会临时浅克隆并返回 commit，不执行下载的安装脚本。更新会执行目标安装器，请先确认信任该来源。使用 `node install.js --upgrade --check --codex` 可离线比较本地包。
- 只处理已由安装器部署、目录摘要匹配的标准配置。版本相同且内容一致时跳过，版本相同但内容变化时允许更新，远端版本较低时跳过。源码工作区和旧版本目录均保留。
- 请先暂停案例写入。配置旁的 `<配置文件名>.npuscout-backups` 保存配置副本、SQLite 在线快照和 cases 文件。备份可能含敏感数据，请妥善保管。新版依赖、MCP 七项技能和合成演示通过后才切换启动命令和入口，保留 env 与其他服务。配置复核失败时尝试恢复，检测到并发修改时停止。
- 回滚切回上一次的程序，保留当前案例数据和后续配置修改。若需恢复数据，请先停用相关服务，另存当前案例库后使用对应 data_backup。切换后刷新客户端或新开会话，调用 npuscout 的 insight_skills 核对 7 项。工具不会重启客户端。
- 自定义启动脚本、特殊 TOML/YAML、DSH 接入包或被修改的安装目录请按[客户端说明](docs/clients.md)手动迁移。卸载时移除对应服务，关闭其进程，仅删除对应 install_dir。案例库默认保留在 InsightLocal。

## 排错

- Node 无法启动时检查终端 PATH，重新打开终端。Python 探测失败时指定 INSIGHT_PYTHON 的完整路径。
- Codex 自动合并需要 Python 3.11+ 的 tomllib。JSON 仅接受标准格式。特殊格式请先备份后手动合并。
- 若输入授权限制了示例目录，请保留限制，在授权范围内使用自备测试数据。不要将案例目录放在数据输入目录内。
- 基础自检无法证明每个专项依赖都可用。Prof 比对可能需要已安装的 msprof-analyze 或现成分析结果。Linux 现场采集另需目标主机权限、Bash 等工具。

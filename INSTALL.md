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

升级时先备份配置和案例库。新版本单独安装，若遇到同名服务冲突，核对后把原服务的 command、args、env 一起切换到新配置，恢复连接。回滚时恢复原服务配置及对应数据备份。卸载时移除对应服务，关闭其进程，仅删除 install_dir。案例库默认保留在 InsightLocal，详见 [使用手册](GUIDE.md)。演示案例位于应用根目录 demo-data。

## 排错

- Node 无法启动时检查终端 PATH，重新打开终端。Python 探测失败时指定 INSIGHT_PYTHON 的完整路径。
- Codex 自动合并需要 Python 3.11+ 的 tomllib。JSON 仅接受标准格式。特殊格式请先备份后手动合并。
- 若输入授权限制了示例目录，请保留限制，在授权范围内使用自备测试数据。不要将案例目录放在数据输入目录内。
- 基础自检无法证明每个专项依赖都可用。Prof 比对可能需要已安装的 msprof-analyze 或现成分析结果。Linux 现场采集另需目标主机权限、Bash 等工具。

# 连接 AI 客户端

使用安装结果的 config_dir。服务名为 npuscout，工具保留 insight_ 前缀。新客户端与旧版共用数据目录时可以读取同一用户的历史案例，仅接入可信客户端。

| 客户端 | 操作 |
|---|---|
| Codex | 在解压目录运行 node install.js --codex，或将 codex.toml 的两个配置段合入用户配置。重新打开会话 |
| Trae | Windows Trae CN 的现有用户设置可用 `node install.js --trae --verify`。其他版本选择设置 → MCP → 本地 → 添加服务，合并 trae-workbuddy.json 中的 npuscout 项并在 Agent 启用 |
| WorkBuddy | 可运行 `node install.js --workbuddy --verify`，使用[官方用户级配置](https://www.codebuddy.cn/docs/workbuddy/From-Beginner-to-Expert-Guide/Function-Description/MCP-Guide) ~/.workbuddy/mcp.json。或从连接器管理或 MCP 管理 → 自定义本地服务，导入同一 JSON。若界面只接受单项则填写 command、args、env |
| DSH | 使用 `dsh web --patch "配置目录/dsh.patch.yml"`，终端模式将 web 改为 tui。避免与旧插件同时启用 |

具体菜单可能随版本不同。安装器只在明确传入注册参数时写客户端配置。client=written 为已写入，unchanged 为已复用，pending 为待接入。已有配置文件发生写入前会备份，请保护备份中的私密信息。

## 发给 Agent 的第一句话

> 请调用芯探 NPUScout 的 insight_skills，列出所有专业技能。然后使用安装目录下的 examples/plog 模拟日志，实际调用日志提取脚本，核对异常的行号和原文，给我案例编号、证据和报告。证据不足请说明还需什么。

## 换一个客户端继续

> 请用芯探查看案例 CASE-替换为实际编号，恢复已有证据。暂时拿不到对端日志，请记录缺失项并提供进一步验证建议。

## 首次连接自检

WorkBuddy 5.13.2 在安装过程中可能没有自动刷新列表。从专家·技能·连接器 → 连接器 → 自定义连接器打开 MCP 服务管理。若显示暂无服务器，点添加 MCP 核对配置文件路径。编辑器中已有 npuscout 时，在 JSON 末尾加一个空格，保存并返回列表。首次连接需本人确认信任。刷新会话后检查 7 个工具。不要反复添加。

Windows 上客户端可能自带较旧的 Node。安装器检测到 Node 版本低于 24 时尝试系统安装路径。若模型在读包之前报 404，请先检查模型是否可用。

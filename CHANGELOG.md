# 版本记录

## 1.1.2 · DSH 接入

- 新增 --dsh desktop、web、headless 和 tui，使用当前已初始化的 DSH profile 和随附解析器，检查重复配置、保留原配置并备份。

## 1.1.1 · 安装兼容性修订

- 新增 --trae 和 --workbuddy，可与 --verify 组合。保留独立的旧 insight 项并备份，遇到不同的同名 npuscout 仍停止。
- Windows 的 Node 版本偏低时查找已安装的 Node 24+。兼容带 UTF-8 BOM 的 JSON。
- 明确不要在安装完成后批量清理，区分安装自检、写入配置和客户端实际调用。

## 1.1.0 · 芯探 NPUScout 本地候选版

- 增加 Agent 安装入口、固定目录部署、配置备份及重复安装检查。
- 增加中文启动菜单、隔离演示和 stdio MCP 自检。缺失必要依赖时返回失败。
- 服务名改为 npuscout。保留 insight_*、INSIGHT_*、InsightLocal、insight.db、旧命令和报告 schema。版本变化可能要求重新规划。

## 1.0.0 · Insight Local

原始基线见 [验证记录](docs/baseline.md)。

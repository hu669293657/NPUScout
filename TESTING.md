# 测试

- `node --test "test/*.test.js"` 验证核心工作流、输入检查、复核与报告。
- `node scripts/test-install.js` 在临时用户目录模拟 Codex 和 JSON 注册、备份、重复安装、冲突及真实 stdio 自检和示例。此测试要求 Python 3.11+。
- [原始专项测试说明](docs/baseline.md) 记录 1.0.0 历史测试。当前客户端 UI、真实模型会话、生产采集和诊断准确率需要单独验证。

- 已初始化 DSH 的机器可运行 `node scripts/test-dsh.js`。使用 DSH 自带 MCP 模块与临时案例，检查示例配置合并、重入、冲突、工具注册和证据回读，不改真实 profile，不调用模型。

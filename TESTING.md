# 测试

- `node --test test/expert.test.js` 验证假设、复核、跨专项因果链、历史参考和六份导出。`npm run demo:expert` 在临时目录创建隔离案例库，返回两轮演示的报告路径。

- `node --test test/scheduler.test.js` 验证多进程抢占、跨轮复用、超时重试、拒绝过期结果、同源限流和宿主并发。

- `node --test "test/*.test.js"` 验证核心工作流、输入检查、复核与报告。
- `node scripts/test-install.js` 在临时用户目录模拟 Codex 和 JSON 注册、备份、重复安装、冲突及真实 stdio 自检和示例。此测试要求 Python 3.11+。
- [原始专项测试说明](docs/baseline.md) 记录 1.0.0 历史测试。当前客户端 UI、真实模型会话、生产采集和诊断准确率需要单独验证。

- 已初始化 DSH 的机器可运行 `node scripts/test-dsh.js`。使用 DSH 自带 MCP 模块与临时案例，检查示例配置合并、重入、冲突、工具注册和证据回读，不改真实 profile，不调用模型。

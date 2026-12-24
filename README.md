# Adatom

个人科研文献工作台 · 0.0.1 阅读器验证版 · Apple Silicon macOS 已实测

当前可以在本机打开单个 PDF，翻页、缩放、选择文字。关闭后不保存文件、进度或选区。另有独立的同步触发规则测试，应用尚未连接数据库、云盘或 AI。请保留原有文献库。

## 试用

已有构建可直接打开 `target/debug/bundle/macos/Adatom.app`。新克隆需先安装 Apple Command Line Tools，然后在工程根目录运行

```bash
scripts/bootstrap-macos.sh
scripts/dev npm run check
scripts/dev npm run tauri -- build --debug --bundles app
```

## 审阅顺序

1. [需求边界](docs/REQUIREMENTS.md) 与 [系统架构](ARCHITECTURE.md)
2. [数据模型](docs/DATA_MODEL.md)、[同步协议](docs/SYNC_PROTOCOL.md)、[AI 和发现](docs/AI_ARCHITECTURE.md)
3. [路线图](ROADMAP.md) 与 [任务和验收](docs/TASKS.md)

开发时先看 [交接记录](docs/SESSION_HANDOFF.md)、[开发环境](DEVELOPMENT.md)、[测试策略](docs/TEST_STRATEGY.md)、[变更记录](CHANGELOG.md) 和 [协作规范](AGENTS.md)。

# 任务与验证对应表

## 0.9.7 项目级写作

| 任务 | 对应检查 |
| --- | --- |
| 目录授权、主文件与分层规则、同一时间只处理一轮、磁盘版本 | `workspace::assistant::tests` |
| 三家客户端的单次权限、拒绝、会话隔离和权限核对 | `agents::project::tests`、`tests/chat.spec.tsx` |
| 直接写入、冲突、停止后刷新与有限撤销、退回仅附文本 | `tests/project.spec.tsx`、`tests/chat.spec.tsx` |
| 首次提示、设置、重开和文献库切换 | `src/qaInteractions.ts`、独立桌面测试 |

## 0.9.6 阅读和连续工作

| 任务 | 对应检查 |
| --- | --- |
| 连续滚动、单页和按页选区 | `tests/pdfFlow.test.mjs`、`src/qaReader.tsx`、桌面交互 |
| 项目、光标和普通会话恢复 | `workspace::bookmark`、`tests/resume.spec.tsx`、`tests/project.spec.tsx`、独立进程重开 |
| 本机附件直读和临时地址 | `tests/table.test.mjs`、`tests/chat.spec.tsx`、隔离 WebView 拖放 |
| 深色选择、公式悬停 | `tests/formula.spec.tsx`、桌面编辑器与对照 |

## 窗口、退出和更新

- `tests/resume.spec.tsx`、`tests/chat.spec.tsx` 与 `tests/resident.spec.tsx` 覆盖本机恢复、退出时的写入和更新行为。平台清单与限制见[桌面生命周期](TEST_STRATEGY.md#桌面生命周期)。

## 文件菜单与布局

- `tests/fileActions.spec.tsx` 覆盖文件树、标签、复制、快捷键、焦点与确认。`tests/project.spec.tsx` 核对主文件、未保存的其他标签、重名、外部更改和库内章节。`tests/app.spec.tsx` 验证书目删除与恢复。
- `src-tauri/src/workspace/files/tests.rs` 验证路径约束、不覆盖重名、版本校验、内容保持和回收失败。`src/qaInteractions.ts` 在隔离桌面中检查三栏实际尺寸、助手位置和文件操作结果。

## 写作配色

- `tests/texDecorations.spec.tsx` 在真实编辑器状态下验证 TeX、BibTeX、Markdown 与纯文本，覆盖编辑、撤销、显隐与点击引用。
- `tests/themes.test.mjs` 与 `tests/themeStudio.spec.tsx` 检查对比度、预览取消、保存、重启和按明暗模式重置。桌面自检在同一份合成稿件上来回切换主题并核对颜色与原文。

## 插件开发文档与示例

- 文献工作台和 AILab 的交接示例只用虚构数据。应用与两平台的离线指南均应保留同一个交接标题。

- 由 [指南](PLUGINS.md) 进入。主题与证据转换在 `tests/pluginExamples.test.mjs` 中用正式解析和导出路径验证。模型包在 `model_packs.rs` 的测试中直接读取发行样例。
- `tests/pluginGuide.spec.tsx` 检查按需加载与复制失败提示，`scripts/test_plugin_guide.py` 检查两个离线手册，`src/guideExercise.ts` 检查真实窗口、面板和代码块宽度。

## 桌面 0.9

- 字体与字号、预览、委托下载及恢复默认由组件测试、Rust 库回归与隔离桌面场景验证。双平台引擎共用字库格式，保存位置不参与个人同步。
- Windows 原生客户端、文件路径、交互测试、安装包和卸载数据保留由 [验收流程](DEVELOPMENT.md) 和私有 Actions 追踪。

## 0.8 外部及本机文字模型

| 目标 | 实现与验证 |
| --- | --- |
| 跨应用交换配置 | `ModelPacks` 支持预览、选择、去重、按项导出。`modelPacks.spec.tsx` 覆盖列表、会话额度及删除确认 |
| 协议与密钥隔离 | `model_packs.rs` 约束字段、地址与回复。离线测试检查预算、写入冲突及密钥不落盘，回环测试验证真实 HTTP 序列化 |
| 阅读、写作和个人同步 | `chat.spec.tsx`、`personal.spec.tsx` 检查逐轮审批、切换端点时清除回传范围、只同步可读记录 |
| 保护研究材料 | `semantic.test.mjs`、`assistant.test.mjs`、`ai.rs` 覆盖逐次许可、仅本机和向量路径隔离。各类自动任务保留独立许可 |

## 0.7 桌面原会话

| 目标 | 实现与验证 |
| --- | --- |
| 保留阅读和写作聊天栏，接续本机 Antigravity 原件 | `NativeChats.tsx` 和 `WritingAssistant.tsx` 提供三个原生来源。合成桌面验收覆盖同题名、同编号的 CLI 与桌面入口 |
| 同一模型服务，分离会话与来源授权 | `agents.rs` 和 `agents/native.rs` 限定桌面配置参数及作用范围。验证默认临时任务与模型目录无此参数 |
| 另一端回复后更新界面，发送前核对 | `useAssistant.ts`、`nativeSessions.ts` 和 `chat.spec.tsx` 覆盖焦点、草稿、审批、来源与编号不符。Rust 测试确认旧历史不触发发送。见[测试策略](TEST_STRATEGY.md) |

## 0.6 原生会话

| 目标 | 实现与验证 |
| --- | --- |
| Codex 原生线程、Antigravity CLI 会话和终端续接 | `agents.rs`、`agents/native.rs` 检查编号、通道、授权和只读要求 |
| 按需浏览、历史文字展示、切换与本机入口 | `nativeSessions.ts`、`NativeChats.tsx`、`useAssistant.ts`、`chat.spec.tsx`、`qaInteractions.ts` |
| 普通手选和后台隔离 | `agents/native.rs` 合成协议、`chat.spec.tsx` 和隔离桌面重启。见[复测说明](TEST_STRATEGY.md) |

## 0.5 工作流

| 目标 | 主要实现和回归检查 |
| --- | --- |
| 阅读整篇 PDF、保留旧版、页码回跳 | `literature.rs`、`objects.rs`、`articles.rs`、`ReadingSummary.tsx`、`readerSummary.spec.tsx`、`literatureTools.spec.tsx` |
| 每日发现与价值提醒 | `Discovery.tsx`、`reminders.ts`、`open_paper.rs`、`DiscoveryFile.tsx`、`reading-ui.test.mjs`、`discoveryFile.spec.tsx` |
| 写作中折叠中文注释、核查来源 | `texScan.ts`、`texDecorations.ts`、`citationAudit.ts`、`CitationCheck.tsx`、`citationCheck.spec.tsx`、`texDecorations.spec.tsx`、`reading-ui.test.mjs` |
| 主题、字号和开发者接口 | [主题指南](THEMES.md)、`check-theme.mjs`、`ThemeStudio.tsx`、`themes.ts`、`themes.test.mjs`、`themeStudio.spec.tsx` |
| 同步状态、预览与列表开销 | `Sync.tsx`、`PersonalSyncPanel.tsx`、`Shelf.tsx`、`TeXPreview.tsx`、`PreviewSelection.tsx`、`qaInteractions.ts`、`diagnostic.ts` |

## 0.4 本机新增功能

| 目标 | 主要实现和回归检查 |
|---|---|
| 一篇一目录、双语书目、左滑删除 | `articles.rs`、`paper_ai.rs`、`PaperTools.tsx`、`SwipeRow.tsx`、`controls.spec.tsx` |
| 项目根目录、预览宽度、选段翻译、手动保存 | `workspace.rs`、`project.test.mjs`、`writer.spec.tsx`、`qaInteractions.ts` |
| 模型和思考强度、Claude 会话、每日发现 | `agents.rs`、`ModelPicker.tsx`、`personal.spec.tsx`、`Discovery.tsx` |

用户已将 M0 到 M6 作为一项连续工作授权。以下表格追踪结果与可以复跑的验证，便于在其他机器上定位问题。实测数据和未覆盖项目见[验收记录](VALIDATION.md)。

| 任务 | 完成内容 | 可复核证据 |
|---|---|---|
| 0.1–0.4 | 私有仓库、独立工作树、工具链、基线与执行授权。托管副本，一键待引用，外部服务默认关闭 | [环境](../DEVELOPMENT.md)、[范围](REQUIREMENTS.md) |
| 1.1 | 初始化、v1 → v2 原子升级、回滚、重启、事务发件箱 | `offline.rs`、`ocr.rs` |
| 1.2 | PDF 拖入、指纹查重、损坏拒绝、磁盘写入错误不产生悬空书目 | `pdf.test.mjs`、`offline.rs` |
| 1.3 | 检索、集合路径、标签、收藏、进度、书目编辑、版本与回收站 | `app.spec.tsx`、`qaInteractions.ts` |
| 1.4 | 一键待引用、多条独立记录、补项目/章节/页码/原文/用途 | `app.spec.tsx`、`evidence.test.mjs` |
| 1.5 | 原生桌面三次启动、跨词定位、回滚和内存记录。Windows GUI 和独立自检已交叉编译，尚无原生窗口验证 | `scripts/qa.mjs`、`scripts/cross-build.sh` |
| 2.1 | 多标签、缩放旋转、选区回跳、版本保留、OCR、Markdown 笔记 | `Reader.tsx`、`qaInteractions.ts`、`ocr.rs` |
| 2.2 | DOI 识别与预览、引文导入导出、Zotero 快照、手工与自动补件 | `scripts/check-citations.mjs`、`zotero.rs`、[格式差异](VALIDATION.md) |
| 2.3 | 普通目录和加密文件、缺件清单、恢复为新库、数据审计 | `profiles.rs`、`offline.rs`、`portable.rs`、`backups.spec.tsx`、`audit.rs` |
| 3.1 | SyncGate、目录锁、乱序补传、幂等、并发分支、墓碑和恢复 | `crates/core`、`folder.rs` |
| 3.2 | 统一网盘目录、认证加密、独立镜像、断线、固定与缓存。自动化检查使用独立临时目录 | `folder.rs`、`verify_replica.rs` |
| 3.3 | 手选问答、临时对话、独立的词典同步、目录用量、离线续写分支与恢复隔离 | `personal.rs`、`personal.spec.tsx`、`chat.spec.tsx`、`qaInteractions.ts`、[同步协议](SYNC_PROTOCOL.md) |
| 4.1 | 本地策略、摘要与翻译、外发权限、预算、证据与缺项 | `semantic.ts`、`ai.rs`、`diagnostic.ts` |
| 4.2 | 版本化向量、维度检查、跨端复用、关键词降级 | `semantic-check.mjs`、`verify_replica.rs --verify-reuse` |
| 4.3 | [PDF 划词](TRANSLATION.md)、系统语言包、材料学示例与本机覆盖、按次 Google 对照 | `translation.test.mjs`、`translation.spec.tsx`、`translation.rs`、`qaInteractions.ts` |
| 5.1 | 跨日期发现、去重与反馈、断线补跑、主机卷标和空间预检 | `crates/station`、`archive.rs`、`capacity.rs` |
| 6.1 | 五套 TeX 模板、引用插入、编译与退出清理、SyncTeX、稿件恢复、助手协议、证据表和数据导出 | `writing.rs`、`scripts/test-tex-exit.swift`、`agents.rs`、`research.rs`、`evidence.test.mjs` |
| 6.2 | 本地项目目录、分章、标签页、冲突恢复、编译映射、表格和 PDF 选页 | `workspace.rs`、`project.test.mjs`、`project.spec.tsx`、`table.test.mjs`、`offline.rs`、`qaInteractions.ts` |
| 6.3 | Codex、Gemini 和 Claude 订阅助手，自然对话、当前选区、补读上限、撤权、原文对照与整批审核 | `agents.rs`、`assistant.test.mjs`、`project.spec.tsx`、[项目指南](PROJECT_WORKSPACE.md) |
| 6.4 | 阅读与写作接续、当前文献关键词定位与分次补读、本机历史和术语确认 | `readingContext.ts`、`chatHistory.ts`、`reading.test.mjs`、`chat.spec.tsx`、`qaInteractions.ts` |

`scripts/dev npm run check` 覆盖不依赖账号的自动化测试。原生应用、附加工具和其他平台的命令见[测试策略](TEST_STRATEGY.md)。

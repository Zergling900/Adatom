# Adatom 的本地优先架构

## 桌面进程与版本

同一数据目录用操作系统文件锁选出唯一的写入进程。第二次启动会更新一个本机唤醒标记，然后直接退出。原进程用文件系统事件接收请求，不监听网络端口，不循环读盘。隐藏窗口与完整退出分开处理。只有托盘初始化成功时，关闭按钮才转为隐藏。版本查询与写入分开，只接受固定 GitHub 仓库的正式版本和当前平台的约定文件名。

工作台关闭前依次检查项目文件、文稿保存和临时对话。阅读位置与会话书签仅在本机维护，恢复时重新核对文献记录、附件散列、文稿范围和历史开关。只显示历史文字和草稿，不恢复执行授权。

## 0.9.4 文献库布局与项目文件

文献库导航使用独立的 `.libraryNav`，避免 PDF 查看器的通用侧栏样式。详情栏使用 `--inspector-width`，主题的 `--info` 只用于颜色。写作区切走时继续保留编辑器状态，隐藏的内容不参与文献库布局。

`ContextMenu.tsx` 处理菜单定位、焦点和关闭。`FileActions.tsx` 把文件树和标签上的手势交给 `useProject.ts`。模型的编辑命令不包含这些操作。文献条目沿用可恢复的书目修订，库内章节随稿件修订，项目文件直接在选定目录中操作。

`workspace/files.rs` 只接受当前项目标识和相对路径。更名目标限定在原目录，使用不覆盖同名文件的系统调用。操作前复核路径组件、文件类型、大小、修改时间、文件身份及已读文本摘要。系统回收失败时保留原件。macOS 在原生侧复制路径，其他平台只在用户选择复制时把路径交给剪贴板工具。绝对路径不写入稿件、助手消息或同步记录。

## 0.9.3 写作区的语法颜色

`writingLanguage.ts` 为编辑器和修改对照选择相同的 CodeMirror 语言。TeX 和 BibTeX 按行维护少量解析状态，TeX 与 `texScan.ts` 共享逐字区域的边界。已有的折叠、引用核查、撤销与编译仍以原文位置为准。Markdown 使用原来的解析器，纯文本没有语法标记。

`syntaxTheme.ts` 把语法类别映射到样式类，`themes.ts` 只从本机选项接受六位十六进制色值。预览和应用只切换 CSS 变量。编辑器无需重建，修改对照的增删颜色和搜索选中状态优先。可选的 `writing.light` 和 `writing.dark` 沿用本机主题设置，缺失时回到默认配色。主题插件格式、资料库和个人同步协议保持原样。

## 0.9.2 插件开发边界

与 AILab 交换数据仍由用户选择文件，名称更新不涉及服务、数据库或协议变更。

文献库设置按需读取构建时打包的 [插件开发指南](docs/PLUGINS.md)。只渲染内置文字和示例，不接收用户脚本，不读取当前文献，也没有新 Tauri 命令。模型配置、主题和用户发起的导出继续走原有校验。独立的 [复核示例](examples/review.mjs) 由开发者在应用外运行，不自动回传结果。

## 0.9.0 设备边界

`FontPicker` 从 `typography.rs` 读取本机目录，按需请求字形。导入期间只暂存，保存时按摘要写入本应用专用字体文件，使用版本检查和原子替换提交索引。切换资料库时沿用设备字体。字体不写入研究库、TeX 项目、对话或同步快照。图表、PDF 原文和公式仍有各自的渲染器。

`win_cli.rs` 在 Windows 上只解析本地原生 .exe，用户环境变量失效时不改选其他安装。客户端使用既有授权，外部模型接口保持原样。发布构建与带 QA 的桌面程序分离，生产打包见[版本发布](docs/RELEASE.md)。

每台终端独立维护一个或多个本机库。办公室断电时，家里的电脑仍能检索已经同步的记录、阅读已取得的 PDF 并继续写作。只有尚未传到本机的文件、网络发现和用户指定的外部推理依赖外部服务。应用不提供入站服务器。

### 自定义模型边界

[模型目录](docs/MODEL_PACKS.md)由桌面端管理，位于应用数据目录，独立于文献库和同步目录。每项配置有不可复用的本机编号。Rust 仅接受预定义协议，运行时密钥和剩余次数在内存中按编号隔离。修改目录时加锁并检查磁盘版本，冲突要求重开应用。发起请求前扣减远程预算，禁用重定向和自动重试。

普通聊天和文献生成在检查材料与权限后经 `agents` 分发。手动翻译和作者摘要沿用当前文献修订的外发校验。原生会话、嵌入向量和自动划词翻译不经此路径。

```mermaid
flowchart TD
    UI[React 文献库、阅读器、证据表和写作] -->|限定命令| App[Tauri 桌面服务]
    App --> Store[本机 SQLite、FTS5 与 PDF 对象]
    App --> Gate[SyncGate 调度]
    Gate --> Transfer[加密文件交换]
    Store <--> Transfer
    Transfer <--> Folder[专用交换目录]
    Folder <-->|用户的同步客户端| Peer[其他终端或归档主机]
    App --> Private[系统翻译、系统模型、本机 OCR 和 TeX]
    App -->|选择目录和手动保存| Files[文件夹项目与只读数据]
    App -->|显式启用| External[文献来源、Google 翻译、外部模型和写作助手]
    Store --> Backup[独立快照]
    Store --> Table[所选数据摘录]
```

| 位置 | 职责 |
|---|---|
| `src/main.tsx`、`Shelf`、`Inspector`、`Forms` | 本机库、筛选、编辑、导入和版本历史。记录保存携带预期的父修订 |
| `src/Reader.tsx`、`pdf.ts`、`Recognition.tsx` | PDF.js 工作线程、视口变换、文本层、批注和本机 OCR。单页画布，换页取消旧渲染 |
| `src/SelectionTranslation.tsx`、`PreviewSelection.tsx`、`translation.ts`、`src-tauri/src/translation.rs` | [划词翻译](docs/TRANSLATION.md)复用 PDF 文字层。自动请求只走本机，文献阅读器额外提供独立的手动 Google 请求。运行时能力来自本机快照。缺组件时保留词典命中，系统错误暂停同一目标的自动请求 |
| `src/EvidenceTable.tsx`、`observations.ts` | 将选段、笔记和引用联系到版本及页码，输出 Markdown、CSV 和 JSON |
| `src/Research.tsx`、`semantic.ts`、`Discovery.tsx` | AI 输入范围和预算、证据定位、向量空间及发现收件箱 |
| `src/Writer.tsx`、`useManuscript.ts` | CodeMirror 编辑、自动保存、冲突和本机草稿恢复、引用源及 PDF 预览 |
| `src/useProject.ts`、`project.ts`、`src-tauri/src/workspace.rs` | 统一库内稿件和外部目录，后端持有当前目录标识，验证相对路径、链接和写入前版本。多层依赖图为排版建立源路径映射 |
| `src/Explorer.tsx`、`TeXEditor.tsx`、`ProjectData.tsx` | 文件树、独立标签、编辑器状态、只读曲线、工作簿、图片和 PDF。`previewCache.ts` 按路径、时间和大小缓存预览，切库失效 |
| `src/useAssistant.ts`、`assistantContext.ts`、`assistantPlan.ts`、`src-tauri/src/agents.rs` | 发送时捕获内存快照，显示实际上下文，核对文献版本，启动独立协议进程。对回复做结构检查、作用域检查、文本比较与操作授权 |
| `src/readingContext.ts`、`src/useAssistant.ts`、`src/ChatTools.tsx` | 同一助手状态在阅读与写作之间移动。选段、页码和 OCR 只从当前附件取得，可用 `matching_pages` 在本篇索引寻找其他页。补读逐次核对 |
| `src/chatHistory.ts`、`src/personalTerms.ts` | 独立于库修订的本机问答与个人词典。历史恢复不执行操作，个人译法只在确认后写入 |
| `src/PersonalSyncPanel.tsx`、`src/personalSync.ts`、`src/personalReplica.ts` | 各设备分别开启。选中的对话和词典独立合并，离线续写保留分支，临时对话跳过持久化 |
| `crates/store/src/folder/personal.rs` | 可选的有界快照，严格核对字段和大小，压缩后加密，每台设备按类别替换自己的文件，不增加文献修订 |
| `src/ChangeReview.tsx`、`src/WritingAssistant.tsx` | 对照编辑器只读。聊天栏集中确认整批修改。仅接受后更新文件缓冲区 |
| `src-tauri/src` | 检查命令参数、原生文件选择、切库、后台执行、TeX、模型和可选助手。前端不能直接指定任意待读文件的绝对路径 |
| `src-tauri/apple/Worker.swift` | 通过标准输入输出接收单次任务，分别使用 Vision、Natural Language 和可用的系统语言模型 |
| `crates/store` | 事务、历史、导入、不可变对象、索引、OCR、备份恢复、加密交换、完整性检查和 SQLite 摘录导出 |
| `crates/core`、`src-tauri/src/scheduler.rs` | 单调计时的同步触发规则、忙时合并和完成时重算 |
| `crates/station` | 桌面与后台主机共用的采集器。主机额外检查挂载、空间、权限和配对 |

## 原生会话

- 0.7 按来源区分 `codex`、`agyDesktop` 和 `agy`。后两者共用 Gemini 模型选择，分别指向本机桌面记录和独立 CLI 记录。普通助手的服务枚举不接受桌面来源。后端固定目录参数，前端无法指定自定义目录。
- `useAssistant.ts` 在可见、空闲、没有待确认或待审核内容时监听窗口焦点。仅对当前桌面会话重新读取，避免轮询。手动刷新始终可在空闲时使用。发送前通过同一进程的 `session/load` 重读可见历史，核对编号、内容摘要和来源版本，检查失败时不下发问题。详情见[AI 架构](docs/AI_ARCHITECTURE.md)。

- `NativeChats.tsx` 按用户选择浏览历史。只读消息仅进入展示组件，不能作为待执行方案。原生上下文与 Adatom 普通问答分开，`nativeSessions.ts` 用设备键保存最近入口。
- `agents/native.rs` 只接受限定操作、服务和会话编号。固定 URI 或程序路径由原生层生成。发送前合并先前版本引用，校验原生返回的编号和许可。操作隔离与客户端边界见[原生会话](docs/NATIVE_SESSIONS.md)。
- 普通写作、书目整理、全文阅读、候选价值判断、模型目录和握手均无原生续接参数。沿用本机数据库版本和交换格式。

## 0.5 的模块边界

| 模块 | 责任与应保持的约束 |
| --- | --- |
| `texScan.ts`、`texDecorations.ts` | 以 UTF‑16 偏移标记 TeX 注释、逐字内容和引用。CodeMirror 装饰与原子范围只影响显示。跨隐藏注释的破坏性操作展开并中止，编译与保存仍使用完整源码 |
| `citationAudit.ts`、`CitationCheck.tsx` | 只沿主文件、活动文件和明确声明的依赖取材。书目独立解析，按键、DOI、规范化题名与年份判断。歧义不自动打开来源，源已变化要求重新核查 |
| `ThemeStudio.tsx`、`themes.ts`、`themes.css`、`syntaxTheme.ts` | 校验 `adatom.theme.v1` 与十组对比度。主题预览与持久设置分离，编辑器使用样式变量，PDF 保持源色。详见[主题开发指南](docs/THEMES.md) |
| `LiteratureTools.tsx`、`literature.rs` | 设备单独授权的候选评估和多页阅读。原文请求由原生层根据已保存的版本组装，每段重查范围。与中文书目、写作助手和兼容接口相互独立。详见[模型与发现](docs/AI_ARCHITECTURE.md) |
| `ReadingSummary.tsx`、`MarkdownView.tsx` | 折叠时只显示开头。展开时转义显示公式，交互仅允许有证据的本地页码，HTML、远程图像和外部链接不可执行 |
| `Discovery.tsx`、`reminders.ts`、`DiscoveryFile.tsx`、`open_paper.rs` | 候选优先级与用户反馈分开保存。仅用户点击后按已收藏的 arXiv 编号向固定服务获取 PDF。其他来源允许手工添加。首份附件写入时核对父修订 |
| `Sync.tsx`、`PersonalSyncPanel.tsx` | 悬停和键盘聚焦读当前交换记录与两条可选渠道，不额外访问网盘。自动阅读结果合并通知，失败保留待发修订 |
| `Shelf.tsx`、`TeXPreview.tsx`、`PreviewSelection.tsx` | 按文献预分组引用意图，按需生成可检索文字。调整宽度时沿用上一次画面，停止调整后刷新画布和选区，避免旧异步结果覆盖新尺寸 |

## 0.4 项目与书目

- 主库仍以修订和不可变 PDF 对象为准。`articles.rs` 生成单篇目录，已生成且未改变的文件不重写。遇到链接、冲突或外部修改时先保护原件。书目删除与恢复带动本机目录在活动区与回收站之间移动。
- `paper_ai.rs` 以设备为单位保存书目授权，根据题名和原摘要的摘要值排队。每次最多 8 条、输入上限 32 KiB。实际请求只含序号、题名、已有摘要和固定说明。校验数量、顺序、空摘要与父修订后整批写回。生成时不持有全局库锁。
- `workspace.rs` 为大型项目维护已展开目录，主稿相对路径和引擎只作为本机重新打开时的提示。写作缓存与文献对象独立。编译按主稿所在目录装配依赖。
- `ModelPicker.tsx` 在写作、每日发现和书目设置间共享操作方式，授权各自独立。写作助手、每日发现及中文书目使用按请求启动的客户端。内置翻译和个人词典无需调用订阅。

## 可靠性边界

1. PDF 先校验并原子发布，再在同一数据库事务中提交业务记录、活动版本和发件箱。写入中断可能遗留无引用对象，完整性检查只报告，不清理。
2. 常规命令通过同一库实例串行写入。后台交换、采集和审计使用独立连接，不占用整个界面的锁。文件传输另有每库独占锁。并发修改依据父修订判定。
3. 网络服务、配对、采集订阅和写作助手各有独立的启用方式。本机 PDF、数据库、普通目录备份与明文导出需要操作系统和用户自主管理访问权限。加密交换目录使用配对密钥，单文件备份使用另行保管的长口令。两种机制互相独立。
4. 同步复制历史，独立快照另行保存。临时传输文件缺失不删除文献，不采用系统时间覆盖分支。
5. PDF 整份载入，单文件上限 256 MiB。画布和识别图像分别限幅，大图解码仍可能占用更多内存。TeX 编译与模型进程有单次时间限制。请只编译可信稿件。
6. 编译和 SyncTeX 都使用短期目录，Unix 权限为 `0700`。预览保留匿名 PDF 文件句柄、内存中的压缩定位索引、源码和书目的独立摘要及引擎名。定位时只短暂写出索引。正常退出时先拒绝新任务，终止仍在运行的编译子进程，再等待后台任务释放工作目录。系统文件对话框在进入该等待范围前完成。明确导出的工程独立保留。
7. 主库和诊断库的标识、根目录及编译开关分离。生产构建不应含诊断入口，参见[验证策略](docs/TEST_STRATEGY.md)。

[持久化](docs/DATA_MODEL.md) · [交换协议](docs/SYNC_PROTOCOL.md) · [模型和采集](docs/AI_ARCHITECTURE.md) · [归档主机](docs/STATION.md) · [研究数据](docs/RESEARCH_DATA.md)

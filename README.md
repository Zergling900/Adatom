# Adatom

**Adatom 是一款把文献阅读和论文写作放在一起的桌面应用。** 读到值得引用的段落时，记下它能支持哪个论点。写 LaTeX 稿件时，可以按章节查找这些证据，点击页码回到 PDF 原文。

[下载桌面应用](https://github.com/Zergling900/Adatom/releases/latest) · [Mac 安装](docs/MACOS.md) · [Windows 安装](docs/WINDOWS.md) · [使用手册](docs/USER_GUIDE.md) · [从源码构建](docs/DEVELOPMENT.md) · [MIT 许可证](LICENSE)

## 第一次使用

1. **导入一篇论文。** 把一份可以选中文字的 PDF 拖进「文献库」，双击打开。也可以先退出 Zotero，再点「添加文献 → 从本机 Zotero 只读导入」。
2. **记下引用理由。** 选中一句话，点「待引用」，在右侧「引用」里写下用途，例如「方法部分，说明样品的制备温度」。
3. **回到原文核对。** 从左侧打开「证据表」，找到刚才的记录，点击页码检查上下文。勾选记录后点「复制引用」，即可拿到能粘进 LaTeX 稿件的 `\cite{…}`。

以上步骤都可以在本机完成，无需 AI 账号。准备写作时，进入「写作 → 打开项目」选择本地稿件目录。[写作指南](docs/PROJECT_WORKSPACE.md)介绍了插入引用、排版和核查来源的方法。

**与 [AILab](https://github.com/Zergling900/AILab) 配合**时，勾选要讨论的证据，导出「证据表 Markdown」，再在 AILab 里点「导入课题」预览。未勾选时会导出全部筛选结果，分享前请核对范围。[查看交接示例](docs/PLUGINS.md#从文献导出到-ailab-复核)

## 下载与安装

**关闭窗口后，Adatom 仍在后台运行。** 左键点击 Windows 任务栏右侧或 Mac 菜单栏的图标可回到原窗口，右键打开菜单，选「退出 Adatom」才会结束应用。Mac 也可以用 ⌘Q。再次启动同一工作区会唤醒原窗口。在「文献库设置」中点「检查更新」。[了解关闭和重开的行为](docs/USER_GUIDE.md#关闭窗口重新打开和检查更新)。

**当前源码 0.9.7**（Mac 构建 19）。在「写作 → 打开项目」选择论文文件夹，再点侧栏的「启用项目助手」，即可让 Codex、Claude Code 或 Antigravity 查阅原稿、读取分层规则并直接改稿。只想看修改建议时选「仅附文本」。请先了解[工具与命令审批](docs/PROJECT_AGENT.md)。另支持 PDF 连续滚动、项目与聊天恢复、[本机文件附件](docs/PROJECT_WORKSPACE.md#在对话中附加本机文件)和 LaTeX 公式悬停预览。本次仅更新源码，公开下载以[最新发行版](https://github.com/Zergling900/Adatom/releases/latest)的 **Assets** 为准。GitHub 的 *Source code* 压缩包供自行编译。

| 电脑 | 选择的文件 | 使用方式 |
| --- | --- | --- |
| Apple 芯片 Mac，macOS 13 及以上 | `*-macos-arm64.dmg` | 打开后将 Adatom 拖入「应用程序」 |
| Windows 11 x64 | `*-windows-x64-setup.exe` | 安装后从开始菜单打开 |
| Windows 免安装 | `*-windows-x64.zip` | 全部解压后双击 `Adatom.exe` |

请核对下载来源和对应的 `.sha256`。Mac 版采用临时签名，未做 Developer ID 签名和公证。Windows 版未签名，需要 [WebView2 Runtime](https://developer.microsoft.com/microsoft-edge/webview2/)。请保留系统安全设置。升级前退出应用，备份文献库和外部稿件目录。

转发已发布的安装包时，请一并附上[引文引擎等第三方组件的许可和源码说明](docs/THIRD_PARTY.md)。

文献默认保存在本机。外部 AI、网盘同步和自动阅读需要另行启用。授权前请核对发送范围与费用。

## 按自己的习惯设置

- 在「文献库设置」里调整[字体与字号](docs/FONTS.md)，或展开[插件开发指南](docs/PLUGINS.md)，查看主题、模型与证据交接示例。
- 在「设置 → 主题 → 写作配色」里预览和调整 LaTeX 注释、命令和公式等六类颜色，浅色和深色各自保存。

## 0.8 的自定义模型

「模型与术语」和普通聊天设置都能展开「导入模型」。可手动填写、导入 JSON 或读取指定端口的本机模型列表。Chalk 与 Adatom 可交换同一份配置。支持 OpenAI Chat Completions、Responses 和 Anthropic Messages 兼容的文字服务。详见[操作指南与配置示例](docs/MODEL_PACKS.md)。

选用自定义模型前可以查看发送目标。密钥与远程请求次数只在本次启动有效。普通对话逐轮确认，自定义服务提出的文件修改先看对照。书目、全文阅读与每日发现要在各自入口另行授权。原有客户端会话与本机词典保持独立。参与手选自定义对话同步的终端请先升级到 0.8。

## 0.7 的原生会话

在阅读或写作右栏点时钟，选择「Antigravity 桌面版」即可按标题或编号查找本机原会话。打开时只读回问答，继续发送时沿用同一个编号。切回窗口会尝试刷新，发现历史已变化时请核对后再发。旧的导入副本仍在「Antigravity CLI」。请等一端回复完再在另一端发送。

用「＋」可新建 Codex、Antigravity 桌面或 CLI 会话。普通对话也能在聊天设置里从下一轮开始保留到同一服务。桌面互通依赖本机官方工具版本和相同的记录目录。环境要求、旧副本和发送边界见[原生会话指南](docs/NATIVE_SESSIONS.md)。

普通对话保留原来的手选同步方式，原生历史与入口仅在相应设备上使用。临时问答、书目处理、全文阅读和每日发现独立运行。

## 0.5 的阅读与写作

- 在写作区切换“隐藏中文注释”，保留文件、撤销历史和右侧助手。点击引用键或“核查”，查看章节、项目书目、文献记录和原页证据。见[写作项目指南](docs/PROJECT_WORKSPACE.md)。
- 在“设置 → 主题”切换外观、调节字号或导入本机 JSON 主题。[主题开发指南](docs/THEMES.md)提供两份完整示例、离线验证和兼容规则。
- 普通文献可单独授权订阅模型通读 PDF 文字层并写带物理页码的中文摘要。保留作者原文、中文简述与旧版。每日发现可另行开启自动价值评估，查看理由、核对问题和次日提醒。新设备默认不外发。见[阅读与发现](docs/USER_GUIDE.md#全文阅读与科研摘要)。
- 将指针停在同步按钮上，或用 Tab 聚焦，查看本机交换时间、待发记录、附件、冲突、手选对话和词典状态。请在网盘客户端确认云端进度。

## 常用操作

- 自行构建的 macOS 应用位于 `target/release/bundle/macos/Adatom.app`，文献独立存放在用户应用数据目录。应用首次打开已存在的库时不会重新复制 Zotero。
- 在阅读器点右侧“AI”，或在阅读和写作时按 `⌘I` / `Ctrl+I`。同一对话可以往返于文献和稿件。点时钟图标可在本机搜索或切换[历史对话](docs/PROJECT_WORKSPACE.md)。
- 检查项目助手权限时，看输入框上方的标签。项目工具可以直接改磁盘文件、运行命令，并可能把读到的内容发给所选模型。启用前请选好目录并备份。文献阅读和自定义 API 不获得项目工具。
- 长期写一篇文章时，点时钟，在那段对话旁勾选“同步”。在每台[已配对设备](docs/USER_GUIDE.md)的“可选同步”里开启“手动选中的对话”。只是问一页论文，点“＋ → 临时对话”，这次问答不会写进历史。
- 在文献、项目 PDF 和排版预览中可以[划词查译](docs/TRANSLATION.md)。内置 32 条材料学示例词，个人词典支持在对话里补充。支持的 Mac 可使用已安装的系统语言。Google 翻译按需配置、手动发送。
- 从空库开始可拖入 PDF，或在“添加文献”里选择引用文件和本机 Zotero。首次使用见 [使用指南](docs/USER_GUIDE.md)。
- 按 `⌘O` 或 `Ctrl+O` 添加文献，在文献库按 `⌘K` 或 `Ctrl+K` 检索，在阅读器按 `⌘F` 或 `Ctrl+F` 查找。`⌘1` 或 `Ctrl+1` 返回文献库。
- 文献列表支持双语题名。向左拖动或双指左滑可显示删除按钮。右侧可打开单篇的文献文件夹。在设置中可独立授权所选订阅处理题名和作者摘要，默认关闭。详见[中文书目与本机副本](docs/USER_GUIDE.md#中文书目与本机副本)。
- 默认保存在本机。在设置里创建[加密单文件备份或普通目录快照](docs/PORTABLE_BACKUP.md)，再按需设置加密交换目录。网盘客户端、模型和发现订阅均需另行启用。保留 Zotero 原库和独立备份。

## 从一个研究目录开始

可以将数据目录和稿件目录放在同一个研究项目下。进入“写作”，点“打开项目”，选择本地研究目录或 Google Drive 桌面客户端已同步的项目。左侧浏览文件，中间切换章节，按 `⌘I` 或 `Ctrl+I` 在右侧从 Codex、Gemini、Claude 中选择模型和思考强度。可以先讨论思路，再说“按刚才的方案改这两章”。改动多时，编辑器用红色显示原文、绿色显示建议，聊天框上方可以全部接受或拒绝。外部项目按 `⌘S` 或 `Ctrl+S` 保存。编辑器选中文字后按 ⌘T 可使用本机翻译。拖动预览左侧分隔条调整 PDF 宽度。见[写作项目指南](docs/PROJECT_WORKSPACE.md)。

## 能做什么

| 工作 | 入口 |
|---|---|
| 整理 | 集合层级、标签、状态、收藏、查重、回收站、全文搜索、文献库检查 |
| 精读 | PDF 多标签、本机 OCR、缩放旋转、恢复位置、高亮与划线、Markdown 和公式、原页回跳 |
| 引用 | 同文多条引用用途、项目筛选、证据表、BibTeX、BibLaTeX、RIS、CSL JSON、三种格式化引用 |
| 研究数据 | 按实验或任务 ID 关联数值、单位、不确定度、条件及出处，导出 CSV、JSON、SQLite |
| 多设备 | 独立本地库、变更历史、加密目录交换、固定和按需 PDF、冲突处理 |
| 研究辅助 | 本机翻译、摘要和语义检索，按授权使用兼容服务，保留来源与页码 |
| 每日发现 | Crossref、arXiv、RSS 收件箱、重点提醒、手动获取已收藏的 arXiv 公开 PDF，可选 Linux 归档主机 |
| 写作 | 多文件 LaTeX、五套模板、引用、双向定位、项目导出，右侧 Codex、Gemini 与 Claude 聊天及受控编辑 |
| 项目数据 | CSV、TSV、工作簿、结构和模拟输出、图片与 PDF。表格选行、统计、绘图和按页引用 |

## 开发与验证

Apple Silicon Mac 安装命令行开发工具后，在仓库根目录运行以下命令。

```bash
scripts/bootstrap-macos.sh
scripts/dev npm run check
scripts/dev npm run qa
scripts/build-macos.sh
```

[开发环境](DEVELOPMENT.md) 说明 Windows 构建与 Linux 双架构测试。[验收记录](docs/VALIDATION.md) 区分本机实测、模拟和未验证项。Windows 另有[独立离线自检包](docs/TEST_STRATEGY.md)。Windows 11 的原生窗口和真实网盘账号尚未联调。[发布流程](docs/RELEASE.md)说明安装包的校验方式和自动发布限制。

## 文档

[主题开发](docs/THEMES.md) · [产品范围](docs/REQUIREMENTS.md) · [路线图](ROADMAP.md) · [任务书](docs/TASKS.md) · [架构](ARCHITECTURE.md) · [数据模型](docs/DATA_MODEL.md) · [同步协议](docs/SYNC_PROTOCOL.md) · [模型与发现](docs/AI_ARCHITECTURE.md) · [归档主机](docs/STATION.md) · [研究数据](docs/RESEARCH_DATA.md)

[测试策略](docs/TEST_STRATEGY.md) · [变更记录](CHANGELOG.md) · [会话交接](docs/SESSION_HANDOFF.md) · [协作规范](AGENTS.md)

## 许可与第三方组件

Adatom 的原创代码和文档采用 [MIT 许可证](LICENSE)，署名为 `Copyright (c) 2026 Zergling900`。你可以使用、修改和再分发，包括商用。再分发软件副本或其实质部分时，请保留版权声明和许可声明。

第三方依赖各自保留原许可。引文排版引擎 citeproc-js 按 CPAL 1.0 分发，所附 CSL 引用样式和语言资源采用 CC BY-SA 3.0。详见[第三方许可与源码](docs/THIRD_PARTY.md)和随包的 `Third-party notices.txt`。上述授权不涵盖导入的论文、附件或个人文献库。

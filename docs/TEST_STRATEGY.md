# 可复现测试

## 项目助手

1. 默认测试不付费。`scripts/dev npm run check` 覆盖目录身份、指纹、并发写保护、单次审批键、错误线程、原生协议样本和切回受限范围。侧栏测试模拟真实的 IPC 顺序，核对许可、拒绝、关闭弹窗、磁盘刷新、撤销、手动输入和停止。普通模式继续验证未授权的工具请求会停止。
2. 运行独立桌面验收，核对「启用项目助手」和设置中的降权选项。QA 进程拒绝真的项目请求。Mac 完整验收会在本地输出 `project.png`、`project-access.png`，不要提交截图。
3. 只有经使用者授权，才在已登录的 Mac 上单独做真实测试。此检查会消耗订阅额度。项目临时生成，包含两个不同目录中的 `AGENTS.md`、中文稿和英文稿，三个校验值均随机产生。提问不带校验值。逐一把下方的 `codex` 换成 `claude` 或 `agy`，测试会检查目标稿及中文稿原件。

```sh
ADATOM_PROJECT_LIVE=synthetic ADATOM_PROJECT_PROVIDER=codex \
  scripts/dev cargo test --locked -p adatom workspace::assistant::tests::live_project -- --ignored --exact --nocapture
```

在上述命令前另加环境变量 `ADATOM_PROJECT_COMMAND=count`，将同时检查是否观察到终端类别的工具事件，并核对模型报告的文件字节数。模型选择在单项测试内，按当前可用的低用量模型维护。出现申请时，检查完整操作和工作目录，只在临时项目内允许预期的只读检查或目标稿编辑。非交互终端、未确认或没有可核对内容的请求默认拒绝。不要设置通用自动批准。测试加固不替代操作系统沙箱。原生会话的读写检查另行进行，避免接入真实私人对话。

## 阅读写作和附件

1. 运行 `scripts/dev npm run check`。用合成数据检查选中目录身份、UTF-8 和 UTF-16 跨段、Office 文档限制、历史隔离、直接发送及过期附件地址。分页几何测试使用一万页的模型。
2. 运行 `scripts/dev npm run qa`。测试应用使用独立标识和临时库。真实 PDF.js 绘制 240 页样本的开头、中间、末尾和返回。检查活动页的文字与同时挂载的画布数量。此数字不代表总进程内存。项目测试完整退出后重开，核对章节、光标、普通对话和未发送草稿。
3. 在具备本地环境的 Mac 上运行 `scripts/dev npm run qa -- --full --views`，增加系统工具生成的合成 Word、编译、SyncTeX、本机设备模型与截图。拖放测试用 WebView 的 File 和 DataTransfer 构造事件。写作问答使用模拟回复，不读取用户下载的原件，不请求外部服务。截图、路径及个人资料不得提交。
4. 手测时分别把文件拖到聊天输入区和文献库。前者只附加本轮，后者使用原有 PDF 导入。取消预览、停止回答、换项目和重启都不得重放旧附件或自动采纳建议。未运行的系统和外部真实模型应单独标明。

## 桌面生命周期

1. 在测试目录中编辑一份草稿。关闭窗口后左键单击托盘图标，确认只有原窗口恢复，右键单击应只显示菜单。再次关闭并启动同一版本，核对原窗口及进程仍在。不要对生产库同时启动旧版。
2. 从菜单选择退出，检查临时内容或未完成操作的提示。取消后编辑应仍在。保存并完整退出，再启动确认本机内容恢复，没有重复发送请求。
3. 保持自动检查关闭，离线手动检查应显示失败，可以稍后重试。联网时核对版本、系统、发布页来源和校验文件。开启每日检查，反复切换焦点应只查一次。禁用后不再自动查。
4. Rust 单测验证同目录互斥、释放、独立目录和版本解析。Windows 打包验收用 `scripts/resident_smoke.py` 测试自己的隔离应用进程。没有可用的系统菜单时会报告鼠标分支未测，仍需在有 Explorer 的机器补测。

## 文件菜单与布局

1. 运行 `scripts/dev cargo test --locked -p adatom workspace::files` 和 `scripts/dev npm run test:ui`。在合成项目中验证变更文件名后仍可保存到新位置，目录、重名和过期的选中项均不能覆盖或删除其他文件。Mac 回车或 Windows、Linux 的 F2 仅对文件控件生效。
2. 运行 `scripts/dev npm run qa`。从写作返回文献库，核对普通详情和 AI 面板。改名时保留扩展名选区，校验重名，取消删除一次，再确认并刷新。诊断程序只把合成文件移到临时项目中隐藏的位置。在 Mac 上复制路径使用独立的测试剪贴板并读回结果。
3. 在具备完整环境的 Mac 上运行 `scripts/dev npm run qa -- --full --views`。核对 `library-return`、`library-narrow`、`library-chat`、`library-chat-small`、`file-menu` 和 `file-delete`。列表宽度应至少占窗口 42%，右栏与主栏相接，助手输入框和发送按钮应在右栏内。
4. 系统回收另在支持回收的一次性测试卷验证。先确认系统为测试文件分配的回收目录也位于该测试卷，移入合成文件后读回原有字节，再恢复文件并卸载测试卷。没有独立回收目录时停止测试。

## 写作配色

1. 运行 `scripts/dev node --test tests/themes.test.mjs` 和 `scripts/dev npm run test:ui`。检查浅色与深色独立保存、预览取消、低对比度修正、行内和跨行公式、转义百分号、逐字内容及 BibTeX 的网址。
2. 运行 `scripts/dev npm run qa`。编辑器正文与六类标记应有七个不同的计算后颜色。青瓷切到松夜再切回，原文逐字相同，文件保持已保存状态。
3. 满足完整自检条件的 Mac 上运行 `scripts/dev npm run qa -- --full --views`。对照合成的 `project`、`dark-project`、`comments`、`writing-palette` 与 `review-small`。确认注释清楚可读、隐藏后公式仍完整、六项色块可见、增删标记优先。截图仅供本机检查。

## 原生会话

1. 运行 `scripts/dev cargo test --locked -p adatom agents::`，核对不同编号拒绝发送、临时通道隔离、翻页、隐藏工具及来源撤权。用 `scripts/dev npm run test:ui` 覆盖新建、切换、延迟读取、刷新、入口移除和同步隔离。
2. 两种桌面自检均使用合成数据，QA 后端拒绝原生会话操作。完整模式可在本机检查 `native-list`、`native-chat`、`desktop-list`、`desktop-chat`、`native-recent` 五张合成截图。两种来源刻意使用相同编号和标题，选中标记应唯一。
3. 仅在已获授权的本机做账号实测。在空目录新建一段明确标有测试用途的会话，让模型记住临时虚构标签，完全退出后仅用原生编号和不含答案的提问检查记忆。核对客户端历史、Adatom 刷新和临时模式。清理时仅操作自己创建的测试记录。
4. 桌面互通的双向测试用独立测试账户或隔离的合成目录。先由 Adatom 给出第一枚虚构标签，再从使用同一测试目录的官方客户端提问并给出第二枚标签。刷新后从 Adatom 提问，内容不含答案。检查总条数、原编号、回复和重复刷新结果。用旧视图发送时必须在 `session/prompt` 之前停止。查验默认 CLI 列表和原有会话未混入测试记录。
5. 核对[桌面旧会话](NATIVE_SESSIONS.md)时只从桌面页按标题和编号读取原件，切换到同名 CLI 副本，再从最近关联打开原件。只比较编号、可见文字条数及是否截断，禁止向旧会话追加测试消息或把记录保存为测试样本。切换其他窗口后在空闲时刷新，输入中的草稿应保留。确认和待审期间不得自动刷新。
6. 无桌面目录、目录为软链接、缺少 ACP 能力、返回不同编号、版本不符或收到实时工具请求时，应失败并保留原会话。检查命令行清理仅作用于本次临时新建的准确编号。

## 0.5 回归范围

使用合成库和测试账号隔离的模拟请求。默认测试不会询问真实订阅或读取个人文献。

- `tests/texDecorations.spec.tsx` 检查显示切换、撤销与重做、编辑边界、隐藏内容跨选、行尾换行和输入新注释。`tests/reading-ui.test.mjs` 同时覆盖转义、逐字环境、CRLF、嵌套项目、引用键冲突与次日上午提醒。确认临时生成的 `references.bib` 不会误报。
- `tests/themes.test.mjs` 和 `tests/themeStudio.spec.tsx` 检查拒绝额外字段、低对比度、非法字符、丢弃损坏配置、预览取消、同 ID 替换、移除、设备隔离，以及[主题指南](THEMES.md)中的所有 JSON。单独验证本地文件可运行 `scripts/dev node scripts/check-theme.mjs my-theme.json`。
- `literature.rs` 用固定回答检查全文分段末页、空白页、无效页码、未结束的输出、受限共用附件、来源改变、撤销、只发送公开字段、存储验证与恢复。`tests/literatureTools.spec.tsx` 以假时钟检查先授权后调用、索引、串行处理、合并发布和失败暂停。`tests/readerSummary.spec.tsx` 检查宽屏、公式、跳转和不执行外链。
- `open_paper.rs` 和 `tests/discoveryFile.spec.tsx` 检查只有手动点击才请求，固定 arXiv 标识和 HTTPS 域名，复核收藏及附件版本、非 PDF 响应和本机文件导入。需独立验证外网时，先取得许可，再运行下方命令。它只在临时库中请求固定的公开 PDF，不使用用户的文献和订阅。
- 桌面重启场景检查实际 WebView 插件导入、主题切换、阅读卡片与公式、页码定位、保留助手的写作视图、候选提醒与收藏、附件校验和同步悬浮提示。截图仅保存在本机忽略目录。完整模式复查 Apple 能力、五种模板、深色预览及窄窗口交互。

```bash
scripts/dev cargo test --locked -p adatom-station open_paper::tests::live_public_pdf_without_user_library -- --ignored --exact
```

## 0.4 回归范围

- `controls.spec.tsx` 检查双指横向滚动、鼠标拖动与删除两步分离，模型切换及延迟返回、手动查词、书目整理授权、同步到达、重复更新和失败暂停。注入模拟调用，无需真实账号。
- `agents.rs` 检查 Codex 错误型号拒绝外发、思考强度透传、Claude 回复校验与 Antigravity 工具拒绝。`paper_ai.rs` 检查输入字段白名单、来源变化、缺摘要和授权。
- `articles.rs` 检查副本生成、外部修改、回收站和链接。`writer.spec.tsx` 检查手动模式与恢复，`personal.spec.tsx` 检查 Claude 手选会话。
- 原生验收使用合成项目，含双语条目、左滑、编辑器翻译与快捷键、个人词典优先级、模型强度、每日发现、手选同步与重启。完整验收另测预览宽度及双向定位。真实订阅短文本调用须单独授权。

## 默认运行

```bash
scripts/dev npm run check
scripts/dev npm run qa
```

第一条执行 TypeScript、Vite、Node 合成测试、Vitest/React 交互、Rust 格式、工作区锁定测试和 Clippy。第二条制作独立诊断应用，在临时库执行首次导入、重启操作和再次重启后的状态检查。默认不要求网盘账户、TeX、外部模型或本机系统生成能力。

- PDF 测试覆盖空文件、页数、缩放、文本抽取、混合语言和查询词定位。原生测试检查跨页命中、文本层选区、旋转、批注、关闭、回跳和阅读位置。
- 写作测试覆盖预览保留期间的目录清理、无定位索引时的 PDF 读取、失效预览、编译失败和退出等待。原生测试为每个合成库分配临时路径，在清理环境前检查有没有残留的 TeX 目录。
- 存储覆盖 v1 迁移及故障回滚、过期写入、重复 DOI、占位补件、旧版本批注、磁盘错误、备份校验、OCR 来源隔离和摘录选择范围。
- 同步覆盖单调调度、连续闲置、忙时手动合并、乱序、重复、损坏包、文件等待、分片重试、缓存释放、离线分支、墓碑、独立客户端镜像和挂载目录消失。
- 采集和模型使用固定响应及模拟器。检查跨日重放、日期区间拆分、反馈、授权失效、输入范围、向量不兼容、证据缺失、限额和无外部调用路径。

## 划词翻译回归

- `tests/translation.test.mjs` 检查 32 条示例词、优先级、复数、换行、歧义词、长文本、数值与其他目标语言。`tests/translation.spec.tsx` 模拟快速切换、缺语言、禁用、外发单击和令牌仅留本次会话。
- `translation::tests` 在内存中检查固定 HTTPS 地址、字段、鉴权、拒绝路径、响应大小和出错时不回显原文。`permits_model` 与通用次数限制另有测试。诊断应用在后端禁止发起 Google 翻译。
- 使用运行环境快照判断系统翻译能力。组件测试提供相反的浏览器标识，核对缺组件时不调用翻译、已知词仍可查、失败后同一目标暂停以及手动恢复。普通桌面验收在合成 PDF 校验词条、翻页、标注与恢复。完整模式在文献、项目 PDF、编译预览中核对浮窗与选段的位置，检查关闭译文、翻页、旋转和 SyncTeX。
- 正式包构建后在支持术语保留的 Mac 上运行 `scripts/dev node scripts/check-translation.mjs`。一次调用捆绑的 Swift 组件，核对 14 条自拟样例中的词语和数字，包括七个不同的小数。不同系统版本的译文可能变化，失败时按原文逐项检查。仅用于功能验证，不能推断论文翻译准确率。

## 阅读对话与词典

- `tests/reading.test.mjs` 覆盖页面、选区、OCR 来源、越权动作、跨文献隔离、术语语法以及化学符号大小写。`crates/store/tests/offline.rs` 以两个当前索引都有相同关键词的合成文件验证按附件查页。
- `tests/chat.spec.tsx` 覆盖两种视图间切换、待审稿件保留、指定页和关键词检索的确认、预览后换页或变更修订时停止发送、页数边界、个人译法更新和撤销、历史启停、来源重验、删除和不同库隔离。
- 桌面合成样例先讨论稿件，再切回 PDF。核对选词只附选段，确认覆盖译法后浮窗立即变化。发起本篇索引补读、核对第二页、切回写作，检验同一对话和恢复旧会话均不会重发整页或重新执行词典修改。再次启动验证词条和问答持久化。诊断版使用预置回复，后端拒绝向真实订阅模型发送任何正文。

## 手选对话和临时问答

```bash
scripts/dev cargo test --offline --locked -p adatom-store --test personal -- --nocapture
scripts/dev node node_modules/vitest/vitest.mjs run tests/personal.spec.tsx tests/chat.spec.tsx
```

- 首项使用独立本机库和临时交换目录。比较同一批 20 个合成对话中任选一个与全部写入的字节数，每个 24 轮。第二组保留一个 24 轮对话，将另外 19 个换成各一轮，再取消这 19 个的选择，检查第二个库接收到的内容。核对连续 100 次相同输入没有改写，24 次修改后目录内仍只有一个对话文件。另测 512 条规律命名的个人词条。随机来源标识会使压缩结果略有浮动。
- 第二项覆盖本机历史升级、未选择与临时消息排除、关闭保存、跨设备续写、撤下一条分支同时续写另一条、24 轮滚动后的分支匹配、词典冲突、容量和过期响应。检查同步不恢复附件、修改操作或直发许可。
- 桌面验收通过隔离应用创建临时目录，确认默认未开启两项同步，勾选后检查用量、实际加密文件内容和重启后的状态。助手回复使用合成内容。不得将这个结果写成网盘在线或跨物理设备测试。

## 写作项目回归

- `tests/project.test.mjs` 检查拆章、同名避让、循环引用、父目录内的数据映射、BibTeX 合并和越界拒绝。`tests/table.test.mjs` 用 `scripts/worksheet-fixture.mjs` 在内存构造压缩与未压缩工作簿，检查隐藏表、缓存公式、损坏输入、表格截断及预览缓存。
- `tests/chat.spec.tsx` 验证同一对话从空白构思到新稿接受、修改指定文件的建议、授权重置和继续交流。该测试使用合成回复和本机编辑器组件。
- `tests/project.spec.tsx` 检查读取合并、切换标签、未保存文字、后到回复、撤销、保存时继续输入、同步冲突、保留两份和移除后的恢复。`tests/assistant.test.mjs` 检查选区与历史边界、补读授权、只读数据、错误动作、敏感改动和非预期提供方。使用模拟响应，不能据此判断写作质量。
- `cargo test -p adatom-store --test offline` 验证旧单文件稿件升级、恢复历史和混合库备份。`workspace::tests` 检查链接、编码、创建冲突与替换过程。`agents::tests` 验证订阅登录类型、Gemini 选项、资料修订、计划模式、权限拒绝和流式拼接。
- 三阶段桌面验收在隔离目录创建合成研究项目。通过模拟的多轮对话提出润色，核对红绿对照颜色、跳转、返回、整批拒绝与原稿一致。再审核五个文件，切换文件、检查窄屏、全部接受，核对未保存选区后取消发送，保存并重开。Node 启动器还提供工作簿、图片和 PDF，核对工作表、图表纵轴和选页范围。完整模式编译分章工程，通过 PDF 双击验证回到章节。仅诊断构建载入队列中的合成回复，后端仍拒绝真实写作请求。
- `scripts/dev cargo test --offline --locked -p adatom -- --ignored --test-threads=1` 一次运行已安装的两套命令行工具禁网握手和两套真实排版测试，含分章 Git 快照。在临时导出仓库测试后续普通暂存仍排除研究数据。Mac 上缺少 `agy`、`codex` 或 TeX Live 时，按下方命令选择已具备的集成条件。

## 没有开发环境的 Windows 电脑

1. 将带 `windows-x64-check.zip` 后缀的自检包解压到独立文件夹。保留同目录的 `WebView2Loader.dll`，系统需要可用的 WebView2 Runtime。日常使用请解压正式的 `windows-x64.zip`。
2. 双击 `Adatom-check.exe`，程序用合成库启动三次。让窗口自动完成，期间不需要输入文献或口令。若从命令行运行，`Adatom-check.exe --no-pause` 不要求按回车。成功退出码为 0。
3. 控制台显示 `first`、`restart`、`reopen` 各自的结果、耗时与应用进程峰值字节数。分别核对导入和失败恢复、选区与稿件操作、重启后状态。任一阶段超时、崩溃或缺失完成标记都按失败处理。测试结束清理临时样本，不会上传报告。
4. 在常用的屏幕缩放设置下运行，记录 `dpr`（设备像素比）、`ink_outside_css`（实际字形超出文字层的最大边距）、`center_y_css`（纵向中心差）及 `highlight_delta_css`（跨词选区转成高亮后坐标与尺寸的最大差）。距离以 CSS 像素计量。采样使用固定的单行 PDF。进程内存不包含其他 WebView 子进程。

另需在正式程序里用合成 PDF 人工检查真实拖放、跨词鼠标拖选、触控和不同 DPI 屏幕之间移动窗口。离线自检不配置云盘、真实模型、OCR 或 TeX。Mac 的隔离诊断版本可用同一启动器，在 `scripts/dev npm run qa` 后执行 `"target/debug/bundle/macos/Adatom QA.app/Contents/MacOS/adatom" --no-pause`。请勿把诊断应用当成生产应用。

## 可选集成

```bash
scripts/dev npm run qa -- --full --views
scripts/dev cargo test --locked -p adatom installed_tools -- --ignored
scripts/dev cargo test --locked -p adatom agents:: -- --include-ignored
scripts/dev cargo test --locked -p adatom-station --lib live_ -- --ignored --test-threads=1
scripts/dev cargo test --locked --release -p adatom-store --lib backup::portable -- --include-ignored --test-threads=1
```

前两项在支持的 Mac 上使用合成文档，检查 OCR、系统模型、TeX 参考文献、五套模板、定位、导出及编译目录限制。第三项包括隔离环境中的本机 Codex、Antigravity 握手及模拟协议消息。第四项向公开书目服务发送固定查询，可能受网络与来源限流影响，未访问个人库。

在完成 `--full --views` 后，还可运行 `xcrun swift scripts/test-tex-exit.swift`。脚本要求可用的系统模型和 TeX。它在新建的合成库中观察源码、书目与编译日志同时存在，检查目录权限，再按进程号、应用标识和路径核对自己启动的诊断应用。在编译期间发出正常退出请求，检查进程退出码和临时目录。不会向其他窗口发送退出请求。

最后一项在临时库跑真实口令加密、回读与恢复，另测错误口令、截断、篡改、不可覆盖、非普通条目和设备身份更新。请用 release 模式运行完整口令测试。默认离线套件只测归档解析、权限边界与界面交互。

互操作复测使用[备份指南](PORTABLE_BACKUP.md)中的交互命令和独立的合成库。用系统 tar 解包后，再通过普通目录恢复。将附件与原始样本逐份比较，核对书目、阅读进度、全文索引、修订历史、库 ID 与设备 ID。不把口令、归档文件或终端日志放入仓库。

## 经授权的离线副本

默认测试不接触用户资料。对已有备份复测时，在 Bash 中将 `BACKUP` 设置为包含 `manifest.json` 的快照目录。保留源库和原始备份不动。

```bash
source scripts/env.sh
cargo build --locked -p adatom-store --bin adatom-library
ADATOM_TEST_BACKUP="$BACKUP" ADATOM_QA_ALL_PAGES=1 npm run qa
cargo run --locked --release -p adatom-store --example verify_replica -- "$BACKUP"
```

第一组诊断将备份恢复到临时新路径，校验引文导出、逐页渲染和 FTS。省略 `ADATOM_QA_ALL_PAGES` 时只绘制每份首张。副本示例在不含任何真实配对信息的临时目录模拟两端，先只拉修订，再固定并逐字节验证。若备份已包含匹配的 Apple 句向量，且已构建 Mac 诊断组件，可在示例的备份路径后添加 `--verify-reuse`。接收端只允许计算两次测试查询，任何文献重算都会使验证失败。

```bash
target/debug/adatom-library audit "$LIBRARY"
node scripts/check-citations.mjs "$LIBRARY"
node scripts/semantic-check.mjs "$LIBRARY" --reuse-only
node scripts/recognize.mjs "$LIBRARY"
```

`LIBRARY` 应为可供测试的文献库副本。打开旧库会执行兼容升级。`index-pdfs.mjs` 会写入本机索引。语义脚本缺少 `--reuse-only` 时可能写入向量。识别脚本仅在指定 `--save` 时登记结果。各脚本只打印汇总或错误提示，日志留在已忽略的本机目录。

## 发布检查

1. 正式构建与 `io.github.zergling900.adatom.qa` 诊断应用分开。检查构建标识、已安装应用的签名和组件可执行性。
2. 对新版本重复执行完整性审计、空库还原和双端交换，保留上一个可用备份。
3. [开发环境](../DEVELOPMENT.md)列出六个包的构建、两种 Linux 测试和 Windows 原生复核命令。检查分发包内没有私有配置、研究资料、测试环境与运行日志。
4. 在仓库根目录用下列命令检查待推送历史，再逐项核对变更。确认目标远端、可见性和分支，保持快进更新。

```bash
git fetch origin main
git diff --check origin/main
git diff --name-status origin/main
python3 scripts/test-publication.py
python3 scripts/check-publication.py origin/main
python3 scripts/check-publication.py --all
```

指定 `origin/main` 时检查该基线之后的所有提交和当前暂存区。`--all` 会从当前分支的第一个提交开始核对。只有三个指纹匹配的原始应用图标可以是二进制。数据库只允许已知的结构和升级脚本。异常路径、个人路径、部分凭据、SQL 导出、研究数据导出和 Git LFS 指针会引发非零退出。检查器不读取文献库，也不联网。仍需人工检查自由文本、目标地址和仓库可见性。

## 本地 Git 推送保护

在本机的正式工作树中，Git 还会在传送对象前运行一份经过核对的 `pre-push` 脚本。它逐个检查本次实际推送的分支和标签所指向的全部历史。即使工作区干净且当前分支正常，另一分支里已经删除的数据库也会阻止整批推送。该检查独立于当前暂存区。使用临时本地接收仓库复测，覆盖正常推送、跨分支混合推送、已删除的文件、伪装后的 SQLite、SQL 文本、含凭据的标签、直接指向文件的引用和标签删除。

Git 不会随克隆复制钩子。要在采用默认钩子目录的新克隆中启用，审阅 `scripts/check-publication.py` 并通过上述测试后，在仓库根目录执行以下命令。需要 Python 3 和可执行文件支持。已有配置时命令会停止，不会更改其他项目或覆盖旧钩子。

```bash
(
  set -eu
  if git config --get core.hooksPath >/dev/null; then exit 1; fi
  hook="$(git rev-parse --git-path hooks/pre-push)"
  test ! -e "$hook" && test ! -L "$hook" || exit 1
  mkdir -p "$(dirname "$hook")"
  cp -n scripts/check-publication.py "$hook"
  cmp scripts/check-publication.py "$hook"
  chmod 700 "$hook"
)
```

更新脚本后用 `cmp scripts/check-publication.py "$(git rev-parse --git-path hooks/pre-push)"` 比较已安装的版本。钩子是本机的额外检查，无法覆盖其他克隆、网页上传或跳过钩子的操作。

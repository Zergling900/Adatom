# PDF 划词翻译

在 Mac 上打开文献，拖选一个词或一句话，停一下就能看到译文。翻译行右侧复制译文，下排复制原文。按 Esc 收起。点“更多”可以使用原有的阅读侧栏。项目文件夹中的 PDF、LaTeX 编译预览也能划词，编译预览保留双击跳回源码。

## 日常使用

- **普通词**直接交给 Apple 翻译。`apple` 会得到“苹果”。想看多义词的具体意思，连同上下文一起选。离线翻译通常只返回一种译法。
- **材料学术语**先匹配随程序提供的 32 条英译简中示例，如 `work function` 得到“功函数”。匹配单个术语时，无需启动系统翻译。未附带 ECDICT、独立大模型或常驻的词典服务。
- **个人用词**在“设置 → AI 模型、术语表与自动摘要 → 术语表”里一行写一对，如 `uncertainty = 不确定度`。同名条目以本机设置优先。那里也可切换目标语言，或关闭 PDF 自动翻译。
- **整句**优先使用系统的高质量策略。支持的系统会把命中的复合术语交给 Apple 保留，尽量避免把 `work function` 译为“工作功能”。`spin`、`relaxation` 等多义单词在句中留给系统判断。单位、正负号、上下标和否定关系请对照原文核实。

只处理有文字层的选段，最长 8,000 个字符。扫描页先用阅读器的本机 OCR 核对文本。译文不自动成为笔记、聊天附件或文献库记录。拖选过程中会合并快速变化的请求。首次翻译需要预热，随后复用同一辅助进程，空闲 90 秒后释放。系统服务的内存由 macOS 管理。

## 换一台 Mac

1. 有私有仓库访问权的 Apple Silicon Mac 安装 Command Line Tools，按下方步骤从仓库根目录构建。初次安装工具和依赖需要网络。已取得源码时，从 `scripts/bootstrap-macos.sh` 开始即可。
2. 在“系统设置 → 通用 → 语言与地区 → 翻译语言”下载所需语言，如英语和简体中文。可参考 [Apple 离线翻译说明](https://support.apple.com/zh-cn/guide/mac-help/mchldd8b3c15/mac)。应用仅使用已就绪的翻译资源，不代为下载。
3. 将完整的 `target/release/bundle/macos/Adatom.app` 复制到用户应用程序目录。先退出旧版本。用一份有文字层的测试 PDF 试选 `apple`、`work function` 和完整句子。

```bash
git clone git@github.com:Zergling900/Adatom.git
cd Adatom
scripts/bootstrap-macos.sh
scripts/dev npm run check
scripts/build-macos.sh
```

该功能使用 macOS 26 引入的已安装语言接口。推荐 macOS 26.4 及更新版本、对应 SDK 和 Swift 6.3 或更新版本，支持单词低延迟、整句高质量和句中术语保留。策略按本机可用情况选择，详见 [Apple TranslationSession](https://developer.apple.com/documentation/translation/translationsession) 与[策略说明](https://developer.apple.com/documentation/translation/translationsession/strategy)。旧系统可用示例词精确匹配。语言不足时不会转发到云端。

Git 只传递程序源码、示例词、测试和说明。每台 Mac 单独管理系统语言、私人术语和凭据。个人文献请使用应用内备份或加密交换目录，勿把文献库目录放进仓库。

## 偶尔使用 Google

本机翻译无需 Google 账号。Cloud Translation Advanced v3 在文献库里提供按次对照，项目 PDF 和编译预览仅本机处理。若决定使用云端，请先确认允许发送选段并了解费用。

1. 准备已启用 Cloud Translation API、具备相应权限与结算设置的 Google Cloud 项目。参见 [Google Cloud 设置指南](https://docs.cloud.google.com/translate/docs/setup)。
2. 在“设置 → AI 模型、术语表与自动摘要”展开“Google 翻译 · 可选”。先填项目 ID 或编号，再填短期 OAuth 访问令牌。已登录 Google Cloud CLI 时可在本机用 `gcloud auth print-access-token` 获取。令牌属于敏感凭据，只填进令牌栏，勿发给聊天助手、写入文件或提交 Git。此处不使用 Gemini API 密钥。详见 [Google 认证示例](https://docs.cloud.google.com/translate/docs/translate-text)。
3. 设置本次启动允许的外部 API 次数，例如 3。保存后生效。初始次数为 0，Google 与外部兼容模型共享 0–100 次，发出的请求即使失败也消耗一次。它只限制次数，不能保证实际费用。
4. 只对允许外发的文献，在“编辑书目”取消“此文献的翻译和摘要仅用本机模型”并保存。这也会解除该文献对其他外部阅读模型的限制，实际调用仍需确认。其他文献保持原设置。
5. 在文献 PDF 中选中文字，点击“发送至 Google”。本机结果仍然保留。未点击、次数为零、版本冲突或仅本机文献都不会向 Google 发送。用完可清空令牌或退出应用，项目与令牌均只保留在当前会话。

请求使用固定的 [translateText 接口](https://docs.cloud.google.com/translate/docs/reference/rest/v3/projects.locations/translateText)，默认通用 NMT。请求正文仅有原始选段、目标语言和纯文本格式，不附标题、上下文、术语表、摘要或来源路径。失败不自动重试。

标准 NMT 文本翻译与 Google AI Pro 的开发者抵扣是两项不同权益。请以 [Cloud Translation 价格](https://cloud.google.com/products/translate/pricing)、[开发者权益](https://developers.google.com/profile/help/benefits)及实际结算账号为准。Adatom 不会替你开通结算、领取额度或验证账户资格。

# Adatom 插件开发指南

从一个问题开始。想改变阅读界面，做主题。想接入文字服务，做模型包。想自动检查论文中的数字，处理主动导出的文件。三条路都能独立测试。Adatom 0.9.1 没有通用脚本加载器，新增常驻按钮或数据库操作需要修改宿主源码并重新构建。

在「文献库设置 → 插件开发指南」可离线读此页。文中路径相对于 Adatom 源码根目录。前两个例子复制 JSON 即可试用，命令行示例供开发者在源码目录执行。

## 五分钟做一款主题

把下面对象保存为 `pine.adatom-theme.json`。在「文献库设置 → 主题 → 导入主题」中打开。看一眼题名、次要文字、选区和按钮。先取消，原配色应不变。再导入并点「应用主题」，重开应用应仍可选择「松林」。

```json
{
  "schema": "adatom.theme.v1",
  "id": "studio.pine",
  "name": "松林",
  "version": "1.0.0",
  "author": "Studio",
  "mode": "light",
  "colors": {
    "surface": "#FBFDFB",
    "quiet": "#F0F5F2",
    "ink": "#1A2C27",
    "muted": "#445C54",
    "brand": "#175649",
    "onBrand": "#FFFFFF",
    "tint": "#DFEFE8"
  },
  "radius": 10,
  "readingFont": "system"
}
```

- 制作自己的主题时换掉 `id`、`name`、`author`。ID 最多 64 个字符，用点分隔至少两段。各段以小写字母开头，随后可用小写字母、数字和短横线。避开内置前缀 `adatom.` 和 `ailab3.`。`version` 使用三段数字，`mode` 选 `light` 或 `dark`。文件不超过 32 KiB。
- `surface`、`quiet`、`tint` 分别用于主背景、次级背景、强调底色。`ink`、`muted`、`brand` 对这三种底色都要清晰。再检查 `onBrand` 对 `brand`。这十组对比度均须至少 4.5。色值使用 `#RRGGBB`，不接受 CSS、脚本或联网资源。
- 可选的 `radius` 为 3–14 的整数，`readingFont` 选 `system` 或 `serif`。具体字体文件和个人字号单独设置。一份主题也可交给 AILab3 的「外观与主题」导入。
- 升级时保留 ID，递增版本并保留上一版 JSON。替换前选「替换并预览」，应用前可取消。要撤销已保存的版本，可重新导入旧文件，或在主题中移除后应用。主题不会通过文献同步自动安装。
- 使用 Node.js 24 时，可离线检查仓库里的范例。完整字段、明暗两套示例及界面检查表见 `docs/THEMES.md`。Mac 使用项目工具时在 node 命令前加 `scripts/dev`。

```sh
node scripts/check-theme.mjs examples/pine.adatom-theme.json
```

## 给 Adatom 和 Chalk 写一个模型包

入口在「文献库设置」、模型与术语或普通聊天设置。把下方内容存为 UTF-8 文件 `local-model.json`。它只描述如何联系模型。`demo-chat` 是占位名，试导入不用运行服务。实际连接前换成自己信任的服务所列的模型 ID。

```json
{
  "schema": "model-pack.v1",
  "models": [
    {
      "protocol": "openai",
      "name": "示例 · 本机文字模型",
      "baseUrl": "http://127.0.0.1:11434/v1",
      "model": "demo-chat"
    }
  ]
}
```

1. 展开「导入模型 → 导入 JSON」，核对预览并勾选需要的行。先取消一次，再导入，确认列表只多了一项。重复导入相同的四个字段会跳过。没有准备好服务时停在这一步。
2. 顶层只写 `schema` 和 `models`。文件上限 128 KiB，模型数 1–128。`name` 为 1–48 个可见字符，`model` 为 1–160 个 ASCII 字符，可用字母、数字和 `._-/:@+`。`baseUrl` 为完整基础地址，最长 320 个 ASCII 字符，不含凭据、查询、片段或最终请求路径。
3. `protocol` 选 `openai`、`responses`、`anthropic`，客户端依次补上 `/chat/completions`、`/responses`、`/messages`。远程使用 HTTPS，HTTP 仅限回环地址。本机代理仍可能向外发数据。
4. 密钥和远程请求次数只在本次启动内另行设置，不能放进文件。只有确认服务可信后才用「测试连接」。这会发出请求，失败也可能计费。状态检查请先用虚构文本。导出时重新核对地址是否适合分享。
5. 换地址时先加新项，试过后再移除旧项。重新导入会产生新的内部编号。Adatom 和 Chalk 可以交换同一个文件，两端各自授权，不能用此文件登录客户端或导入会话。

配置只声明文字协议，不能添加新工具、执行任意程序或自动获得整库访问权。详情见 `docs/MODEL_PACKS.md`。新增服务协议要修改 `src-tauri/src/model_packs.rs`、`src/ModelPacks.tsx` 和两端的测试。

## 从文献导出到 AILab3 复核

目标是把一条观测值连同出处带给研究室。以下数字均为虚构，不能引用。只想交接文件时，可直接用步骤 1 和 4 的 Markdown 或 CSV，跳过开发工具。

1. 在阅读器选一段文字，点「待引用」，填写图号与用途，点「添加数据摘录」。在「证据表」筛选并勾选要交出的记录。没有勾选时会导出当前筛选结果。先核对条数。证据表 Markdown 适合交接摘录，数据 CSV 适合对照，数据 JSON 适合编写独立工具。没有数值摘录时只能导出 Markdown。
2. 先用内置的虚构记录。在一个可写的源码副本根目录用 Node.js 24 执行下列命令。用 `--example` 时在内存里生成一条观测值。以后可把 `--example` 换成自己导出的 JSON 文件路径。工具只读一个不超过 4 MiB 的普通文件，只在指定位置新建 Markdown。无需依赖包、账号或网络。已经有同名文件时换一个输出名。

```sh
node examples/review.mjs --example review.md
```

3. 打开 `review.md`，应看到「读图估计」、`0.0470`、`eV`、`± 0.0030 eV`、文件第 7 页和 `Fig. 2`。示例保留版本和文件指纹，省略原文摘录、文献标题、稿件路径及项目名称。输出仍有引用键、标识、条件与方法，分享前要逐行检查。
4. 在 AILab3 用 ⌘O 或 Ctrl+O 打开「导入课题」，选择复核清单或刚导出的 CSV、Markdown。确认预览，再导入。不要把观测值 JSON 当作聊天存档或工作流插件安装。只需复制一句时也可在已有课题选「仅记笔记」。
5. 在课题中记下实际的记录编号。用 AILab3 的「Adatom 证据复核」模板，填入编号后自行决定是否发送。将值得保留的核对结果手动带回对应的笔记，先核对 PDF 版本和页码。两边不自动回写。

## 怎样改造证据处理工具

从 `examples/review.mjs` 的 `review(data)` 开始改。它把一个导出对象转换为一段文字，输入输出和文件操作分开。导出的实际结构由 `src/observations.ts` 中的 `observationJSON` 生成。建议先实现一个小目标，例如另列「待补页码」的记录。

- 入口检查 `schema` 为 `adatom.observations.v1`，逐项读 `records`。每条摘录的键为 `intentId` 与 `id` 的组合，引用键只供人阅读。比较两次导出还需核对 `paperId`、`paperRevision`、`intentRevision` 和 `pdfSha256`。同号异版应保留差异，不能直接覆盖旧值。
- `value`、`unit`、`uncertainty` 是文本。`0.0470`、`<0.05` 和区间要原样保留。`origin` 为 `reported`、`estimated` 或 `calculated`，分别是文中报告、读图估计和自行计算。单位换算另存，空的不确定度代表未知。
- `page` 为从 1 开始的文件页序，缺失为 `null`。`figure`、`pdfSha256` 可为空。条件不全时列为待核。示例拒绝空数据、未知来源和重复键，不把这些情况解释成零值。
- 自选是否输出 `runId`、`excerpt`、`project` 等敏感字段。它们可能含路径或未发表文字。把文献内容作为数据处理，避免拼接到命令、HTML 或模型指令。只读导出快照，不直接打开活动库或云盘同步目录。
- 回归命令如下。测试从真实导出函数生成合成记录，再检查边界与输出。SQLite 快照的字段名是蛇形写法，例如 `intent_id`，另见 `docs/RESEARCH_DATA.md`。

```sh
node --test tests/pluginExamples.test.mjs
```

## 需要增加原生功能时

例如增加一种导出格式，先在独立文件里实现转换，写两条正常和两条失败用例。需要长期出现在界面里时，再走源码变更。

1. 从 `src/EvidenceTable.tsx` 取得已经筛选和勾选的记录，复用 `src/evidence.ts` 和 `src/observations.ts`。让用户确认输出范围和位置，取消时不落盘。避免直接写个人目录、覆盖旧稿或扩大选择范围。
2. 只有现有接口不够时才加 Rust 命令。在 `src-tauri/src/main.rs` 核对注册点，后端重新验证请求，沿用现有保存对话框。新字段涉及文献版本、备份或同步时先读 `docs/DATA_MODEL.md` 和 `docs/SYNC_PROTOCOL.md`。
3. 修改主题前同时检查 `src/themes.ts`、`src/ThemeStudio.tsx` 和 `scripts/check-theme.mjs`。保留旧格式回读，跨应用文件要用同一份样本在接收端实际导入。
4. 用合成库覆盖取消、错误文件、重启、不同字号、窄窗口和中文路径。完整构建与桌面回归步骤在 `docs/DEVELOPMENT.md`。只分享示例、版本要求、测试方法和回退说明。保留自己的上一版源码与文件。

## 交给 AI 协作的任务示例

```text
请为 Adatom 的导出文件写一个离线检查器。先读当前仓库的 docs/PLUGINS.md 和 src/observations.ts。
只接收主动导出的 adatom.observations.v1。列出缺页码或缺单位的记录，保留原值、来源和修订编号。
用虚构数据验证未知单位、空页码、重复编号以及已有输出文件。不得连网、读取个人库或改写输入。
交付源码、可运行示例、预期输出、限制与撤销步骤。如果现有格式不够，请先说明缺口。
```

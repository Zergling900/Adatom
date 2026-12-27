# 从阅读证据到研究数据

需要浏览原始 CSV、Excel 工作表、模拟输出或插图时，请先看[文件夹项目与数据预览](PROJECT_WORKSPACE.md)。文件预览只在当前会话使用。下文描述保存在文献库、可追溯到引用记录的数值摘录。

记录一个数值时，先选中原文，点“待引用”，逐项填写项目、图表和用途。再点“添加数据摘录”。一条引用可以关联多个数值，每项单独标注来源。没有 PDF 时也可以记录，页码和文件指纹会相应留空。

| 字段 | 合成示例 | 如何核对 |
|---|---|---|
| 物理量或指标 | 扩散势垒 | 写清定义和比较对象 |
| 数值、单位 | `0.420`、`eV` | 分开输入，照录原始有效数字、区间和上下界 |
| 不确定度 | `±0.015 (1σ)` | 保留原文说明。未报告时留空 |
| 来源 | 文中报告 | 读图估计和自行计算另有选项 |
| 方法、条件 | DFT / NEB，W(110) | 补充体系、参数、温度或适用范围 |
| 关联记录 ID | `run-031` | 用于和自己的实验或计算结果连接，不会自动访问该任务 |

以上仅为演示数据，不代表实际材料参数。

关联实验编号之外，也可在证据表选择 [AILab3 问题](VAULT.md)。实验编号、文献原页和问题编号分别保留。普通导出的格式不变。

## 选择范围

在“证据表”按“数据摘录”、研究项目或关联 ID 筛选。勾选后导出所选行，未勾选时导出筛选结果。每条引用可能包含多个数值。页码、摘录原文、题名、引用键、DOI、项目、稿件和记录 ID 都可能包含个人研究信息。导出文件为明文。

- **Markdown** 提供可读的整张证据表，按引用逐行列出。
- **CSV** 每个数值一行，UTF-8 带 BOM。可能作为公式执行的文本会增加前导单引号。用表格软件打开时请按文本导入数值列，避免自动转换。
- **JSON** 的 `schema` 为 `adatom.observations.v1`。`records` 中每条记录带 `id`、`intentId`、`intentRevision`、`paperId`、`paperRevision`、`pdfSha256` 和 `page`。数值为字符串。适合进一步分析及版本比较。
- **SQLite** 生成新的独立数据库，单表 `observations`，`user_version=1`。导出前核对当前版本、冲突和归属。数据库不包含完整论文、私人笔记、模型摘要和凭据。

## SQLite 字段速查

导出表共有 24 列。`page` 是从 1 开始的整数，无页码时为 `NULL`。其他列均为文本，未填项用空字符串表示。跨次导出比较同一条摘录时，使用联合主键 `(intent_id, id)`。同一篇文献或同一项计算可以对应多条摘录。

| 用途 | 列名 | 说明 |
|---|---|---|
| 数值 | `quantity`、`value`、`unit`、`uncertainty` | 指标、数值原文、单位和误差说明。数值可能包含范围或不等号 |
| 观测背景 | `origin`、`method`、`conditions`、`run_id` | 来源类别、方法、条件和可选的实验或计算编号 |
| 摘录与用途 | `intent_id`、`id`、`intent_revision` | 引用记录 ID、摘录 ID 和该引用的导出版本 |
| 文献 | `paper_id`、`paper_revision`、`cite_key`、`title`、`doi`、`year` | 文献 ID、导出版本、引用键及书目信息 |
| 原文定位 | `pdf_sha256`、`page`、`figure`、`excerpt` | 具体文件的指纹、文件页序、图表号及原文选段。文件页序可能与印刷页码不同 |
| 写作位置 | `project`、`manuscript`、`section` | 研究项目、稿件和章节 |

更新书目会改变 `paper_revision`，更新引用或摘录会改变 `intent_revision`。保留这两列可以判断两次导出的记录是否来自同一版本。

## 离线分析示例

用 `sqlite3 -readonly Adatom-observations.sqlite3` 打开导出的数据库。以下查询按关联编号取出原文及数据。

```sql
SELECT run_id, quantity, value, unit, uncertainty, origin,
       method, conditions, cite_key, page, figure, excerpt, pdf_sha256
FROM observations
WHERE run_id = 'run-031'
ORDER BY quantity, unit, page;
```

来源分别用 `reported`、`estimated`、`calculated` 表示。先检查定义、单位与不确定度，再决定哪些行可比较。应用不会换算单位或自动平均数据。每次导出都是独立快照，不会与外部数据库双向写入。

# 本机数据模型草案

每个库分配 library_id，各实体离线生成 UUID。DOI 规范化用于候选查重，附件 SHA-256 标识具体字节。二者均不充当论文主键。时间用 UTC 展示，冲突按因果版本判定。

| 关系 | 主要字段与约束 |
|---|---|
| paper、author、paper_author | title、doi、journal、year、abstract_original、source、read_state、cite_key。按 ordinal 排序作者，库内引用键唯一 |
| attachment、local_copy | paper_id、hash、size、mime、version。按设备记录状态、pinned、last_access。多篇可引用同一对象 |
| collection、tag、membership | 集合有 parent_id，禁止环。集合与标签各有多对多关系，移除成员不删除论文 |
| progress、annotation | 每设备保存页码和偏移。批注绑定 hash、页码、归一化矩形列表、旋转、原文、上下文、类型和颜色 |
| note、note_revision | paper_id、Markdown、父版本列表。并发分支均保留 |
| project、manuscript、citation_intent | 论文必填。项目、稿件、章节、目的、页码、选段、图表、批注链接和备注可空。默认待引用，可标已引用。同一组合允许多记录 |
| summary、embedding | 输入指纹、证据、模板与模型版本，向量指向具体摘要修订 |
| subscription、candidate、job | 数据源、游标、去重键、反馈、重试、成本和状态。收藏才建立正式文献 |
| change、outbox、applied、conflict | 变更、待发布、已应用与冲突记录，详细字段见同步协议 |

例如读到第 7 页 Fig.4 时先按一次待引用，稍后归入 W-Fuzz 的 Discussion，填写“对比沟壑生长方向”和“核对实验温度”。同文的另一条方法引用独立结案。

## 存储和恢复

应用数据目录按库分隔。db/ 放本机 SQLite，objects/ 按指纹分片，staging/ 暂存下载，cache/ 放缩略图和派生索引。设备凭据放系统钥匙串。源码、工具、云盘交换目录和备份均在库外。

1. 导入流式写临时文件，检测磁盘空间、长度、格式与指纹。相同字节可复用，DOI 冲突交用户判断。落盘后同卷原子重命名，再提交关联记录及变更。崩溃遗留的孤立对象先隔离核对。
2. 修改用单事务更新实体、版本和发件箱。索引延迟更新时保留待处理标志。替换 PDF 新建版本，旧批注须显式重定位。
3. 占位、下载中、已验证、失败分别显示。离线缺件保留条目。只按最近最少使用策略清理可再生缓存和已确认远端可取的非固定副本。打开中、未上传、固定或唯一文件禁止回收。
4. 删除先入回收站，恢复产生新事件。清理条件见同步协议。数据库升级前做一致性快照，按 schema_version 顺序迁移并检查外键；失败保留原库，禁止降级写入。

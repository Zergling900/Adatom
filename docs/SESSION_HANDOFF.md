# 下次会话从这里开始

正式工作树为 ~/program/Adatom，远端 Zergling900/Adatom，私有，main。保留原 ChatGPT 工作区副本，不回写。先核对 git status -sb、git remote -v 和 git log -1，再读 [任务书](TASKS.md)。首次推送状态以 git fetch origin 后比较 HEAD 和 origin/main 为准。

## M0 实测

项目内工具链迁移后 npm ci 离线成功。npm run check 通过，Node 2 项、Rust 6 项。Tauri debug app 成功打包，桌面端实测双页合成样本、125% 放大、双击选词、关闭。旧监听故障未重现。双击可选中正确单词，但示例的选区边缘有轻微偏移，跨词拖选未确认。尚未验证复杂论文、Windows、Linux、签名公证或全新机器引导。

## 审查结论与下一步

- Reader 持有当前文件，Page 切换会取消渲染并清理节点。文件整份载入，默认关闭 WASM，复杂字体和大图需要专项样本。先评估字体度量与文本层样式，再实现持久批注。
- SyncGate 仅处理内存时序。桌面端尚未依赖 adatom-core，未持久化数据，无后台同步、AI 或网盘连接。接入执行器时确保错误和取消也结束当前轮。
- 当前暂停于架构审阅。获准后建议从 1.1 开始，在临时库实现最小迁移与原子写入测试。先验证离线导入、待引用和重启恢复，再扩展功能。保留正式 Zotero 库不动。

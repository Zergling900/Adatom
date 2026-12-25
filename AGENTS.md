# Adatom 协作规范

- 用中文沟通。先读 [README](README.md)、[会话交接](docs/SESSION_HANDOFF.md) 与 [任务书](docs/TASKS.md)，核对分支及已有修改。M0 至 M6 已获整体推进授权，无需逐阶段等待确认。
- 在私有独立仓库开发。保留原 ChatGPT 项目镜像、同级项目与同步来源。个人文献、附件、截图、密钥、日志、本地构建目录和机器路径都不得进入仓库。
- 优先使用合成数据。此次用户授权在本机只读复制 Zotero 做验证。保留原件，不改 SQLite，不跟随链接，不把存量文献、向量或提示发往外部。其他环境复测使用自建样本或已获授权的本机副本。不会因功能已实现就自动开启外部服务、定时任务或付费推理。
- 使用 `scripts/dev`，工具安装在项目的 `.tools` 下。修改数据格式须保留历史、迁移保护、离线重启与备份恢复测试。不能覆盖用户的旧库，不能把运行中的 SQLite 交给同步客户端。
- 修改后运行 `scripts/dev npm run check`。桌面改动运行 `scripts/dev npm run qa`，在满足条件的 Mac 上再运行 `scripts/dev npm run qa -- --full --views`。构建生产包前清除 QA 环境变量。分开记录实机、虚拟机、用户态模拟、交叉编译和未跑的项目。
- 提交前检查暂存清单、密钥、路径和个人资料。推送前运行 `python3 scripts/check-publication.py origin/main` 和 `python3 scripts/check-publication.py --all`，检查全部待发历史。使用本地推送保护时核对已安装脚本，参见[测试策略](docs/TEST_STRATEGY.md)。更新架构、交接、任务、变更与复现实验。保持远端私有，禁止强推和自动对外发布。

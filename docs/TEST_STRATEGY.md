# 可复现测试

## 默认运行

```bash
scripts/dev npm run check
scripts/dev npm run qa
```

第一条执行 TypeScript、Vite、Node 合成测试、Vitest/React 交互、Rust 格式、工作区锁定测试和 Clippy。第二条制作独立诊断应用，在临时库执行首次导入、重启操作和再次重启后的状态检查。默认不要求网盘账户、TeX、外部模型或本机系统生成能力。

- PDF 测试覆盖空文件、页数、缩放、文本抽取、混合语言和查询词定位。原生测试检查跨页命中、文本层选区、旋转、批注、关闭、回跳和阅读位置。
- 存储覆盖 v1 迁移及故障回滚、过期写入、重复 DOI、占位补件、旧版本批注、磁盘错误、备份校验、OCR 来源隔离和摘录选择范围。
- 同步覆盖单调调度、连续闲置、忙时手动合并、乱序、重复、损坏包、文件等待、分片重试、缓存释放、离线分支、墓碑、独立客户端镜像和挂载目录消失。
- 采集和模型使用固定响应及模拟器。检查跨日重放、日期区间拆分、反馈、授权失效、输入范围、向量不兼容、证据缺失、限额和无外部调用路径。

## 可选集成

```bash
scripts/dev npm run qa -- --full --views
scripts/dev cargo test --locked -p adatom installed_tools -- --ignored
scripts/dev cargo test --locked -p adatom agents:: -- --include-ignored
scripts/dev cargo test --locked -p adatom-station --lib live_ -- --ignored --test-threads=1
```

前两项在支持的 Mac 上使用合成文档，检查 OCR、系统模型、TeX 参考文献、五套模板、定位、导出及编译目录限制。第三项包括隔离环境中的本机 Codex 握手及两种写作协议的录制消息。末项向公开书目服务发送固定查询，可能受网络与来源限流影响，未访问个人库。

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
3. [开发环境](../DEVELOPMENT.md)列出五个包的构建、两种 Linux 测试和 Windows 原生复核命令。检查分发包内没有私有配置、研究资料、测试环境与运行日志。
4. 在仓库根目录用下列命令检查待推送历史，再逐项核对变更。确认目标远端、可见性和分支，保持快进更新。

```bash
git fetch origin main
git diff --check origin/main
git diff --name-status origin/main
python3 scripts/test-publication.py
python3 scripts/check-publication.py origin/main
```

最后一条会读取待推送的每一份提交和当前暂存区。新增的二进制、异常路径、非源码文件、个人路径、部分凭据特征及库文件会引发非零退出。数据库只允许已知的结构和升级脚本。负例测试覆盖伪装成源码的 SQLite、暂存私有文件、历史中已经删除的数据库。检查不读取文献库，也不会联网。路径规则无法识别所有形式的敏感文字，仍需人工检查。

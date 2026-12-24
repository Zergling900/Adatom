# 开发环境

在仓库根目录通过 scripts/dev 执行命令。它按脚本路径推导 .tools，设置 Node PATH、CARGO_HOME、RUSTUP_HOME 与 npm 缓存。需要持续交互时可在 Bash 或 Zsh 中 source scripts/env.sh。无需修改登录配置。

## Apple Silicon macOS

新克隆先用 xcrun --find clang 检查 Command Line Tools，再执行 scripts/bootstrap-macos.sh。脚本校验 Node 和 rustup 安装包的 SHA-256，安装锁定工具链、npm 与 Cargo 依赖。首次引导需联网。本次使用迁移后的工具链和缓存，未在空白系统重装。

验证基线为 Node 24.24.0、Rust 1.101.0、Tauri 2.13.1、React 19.3.1、TypeScript 7.1.2、Vite 8.4.6、PDF.js 6.5.438。保留两个 lock 文件。

```bash
scripts/dev npm ci --offline --no-audit --no-fund
scripts/dev npm run check
scripts/dev npm run tauri -- dev
```

第一行仅供缓存完整时重建依赖。开发服务绑定 127.0.0.1:1420。停止开发进程后打包

```bash
scripts/dev npm run tauri -- build --debug --bundles app
```

产物在 target/debug/bundle/macos/Adatom.app。该构建仅供本机试用。Windows、Linux 尚无引导脚本。迁移时重新生成 node_modules、dist、target 和 src-tauri/gen，避免复用旧路径。

## 排障

旧工作区曾报 FSEventStreamStart returned false。正式目录重新构建成功，路径和执行权限都变化了，无法单独归因。复现时记录工作目录、权限与 CLI 日志，分开运行 npm run build、cargo build -p adatom --features tauri/custom-protocol --locked 和打包，区分编译与文件监听故障。不要全局放宽权限。

npm ci 提示 fsevents 安装脚本尚未配置许可，Vite 提示分块较大。本次检查均完成。升级依赖时重新审查脚本，按冷启动测量决定是否延迟加载 PDF.js。

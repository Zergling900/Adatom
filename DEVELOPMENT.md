# 构建与开发

## 0.9 双平台入口

当前打包说明和 Windows 复现实验见 [桌面构建向导](docs/DEVELOPMENT.md)。日常验证继续使用 `scripts/dev npm run check`。Mac 上用 `scripts/dev python3 scripts/verify.py --package` 串联校验、原生交互测试和安装包检查。较早的单平台自检或本地打包脚本继续用于补充检查。

当前工具链使用 Node 24.24.0、Rust 1.101.0、Tauri 2、React 19、TypeScript 7 和 PDF.js 6。依赖以 `package-lock.json` 与 `Cargo.lock` 为准。工程根目录执行命令。macOS 下 `scripts/dev` 设置项目内的 Node、Cargo、rustup 和 npm 缓存目录，无需改动用户登录配置。交互式使用可以 `source scripts/env.sh`。

选择性同步的本机合并代码使用现有前端依赖。`adatom-store` 直接引用锁文件中已有的 `flate2`。验证时使用单独的合成文献库和临时目录，参见[可复现测试](docs/TEST_STRATEGY.md)。

## Apple Silicon Mac

需要 Command Line Tools 和可用的 Swift 编译器。首次引导联网下载工具及锁定依赖。只在缓存已完整的环境使用离线安装。

```bash
xcrun --find clang
scripts/bootstrap-macos.sh
scripts/dev npm run check
scripts/dev npm run qa
scripts/dev npm run tauri -- dev
```

Vite 仅监听 `127.0.0.1:1420`。停止开发服务再制作发行包。生产和诊断构建会写同一个 `dist`，请串行运行。

```bash
scripts/dev npm run qa -- --full --views
scripts/build-macos.sh
```

构建[系统划词翻译](docs/TRANSLATION.md)推荐 Swift 6.3 与 macOS 26.4 或更高版本的 SDK。Swift 6.2 和 macOS 26.0 的已安装语言接口支持基础翻译。`build.rs` 按目标架构编译并捆绑 `adatom-apple`，运行时按系统版本选择功能。示例词随前端一起构建。运行时通过 macOS 专用的 `objc2` 可用性检查和随包组件判断是否启用系统翻译。依赖已锁定。正式包生成后可在已具备英译简中资源的 Mac 上运行 `scripts/dev node scripts/check-translation.mjs`。

`--full` 使用本机的系统模型、已就绪的英译简中资源和可用的 TeX 工具。`--views` 保存合成库的 WebView 截图到 `.tools/views`。发布脚本清理诊断环境变量，检查前端包和标识，并对应用做本机临时签名。产物在 `target/release/bundle/macos/Adatom.app`，命令行工具位于 `target/release`。本机运行可复制整个 .app 到用户应用程序目录，避免覆盖正在运行的旧版本。该签名没有公证或公开发布能力。

## Windows 11 x64

本机开发需要可用的 C++ 构建工具、Windows SDK、Rust MSVC、Node 24 和 WebView2 Runtime。PowerShell 在仓库中运行以下命令，要求依赖已就绪。

```powershell
npm ci --no-audit --no-fund
npm run check
npm run qa
npm run tauri -- build --bundles nsis
```

原生 NSIS 发行需在 Windows 环境进一步验证。从 Apple Silicon 交叉编译可使用仓库固定的 [LLVM-MinGW](https://github.com/mstorsjo/llvm-mingw/releases/tag/20261215) 和 Rust `x86_64-pc-windows-gnullvm` 目标。

```bash
scripts/bootstrap-cross.sh windows
scripts/cross-build.sh windows-check
scripts/cross-build.sh windows
```

`windows-check` 使用 `qa-runner`、独立应用标识、合成输入和 debug 目标。正常构建先清除诊断环境。两者都生成前端资源，请依次运行。打包后，使用[离线自检](docs/TEST_STRATEGY.md)比较屏幕缩放及重启记录。

将 `target/x86_64-pc-windows-gnullvm/release` 下的 `adatom.exe` 与同目录的 `WebView2Loader.dll` 一起使用。`adatom-library.exe`、`adatom-station.exe` 是命令行工具。

## Linux 归档工具

从 Linux 原生构建可使用 `cargo build --locked --release -p adatom-store -p adatom-station`。从 Apple Silicon 交叉构建时需要 CMake、Python 3、pip 和开发工具。Zig 和两个 musl 目标安装在项目环境。

```bash
scripts/bootstrap-cross.sh linux
scripts/cross-build.sh linux
scripts/bootstrap-cross.sh guest
scripts/cross-build.sh guest
scripts/bootstrap-cross.sh guest-x64
scripts/cross-build.sh guest-x64
```

`guest` 使用 [Alpine ARM64](https://dl-cdn.alpinelinux.org/alpine/v3.25/releases/aarch64/) 内核和 BusyBox。`guest-x64` 在同类访客内增加 [Debian QEMU 用户态程序](https://packages.debian.org/trixie/arm64/qemu-user/download)。访客使用临时内存盘、两个虚拟核心和 768 MiB 内存，不挂载宿主文件系统，不接入网络。串口日志位于 `.tools/guest`。请保留校验和检查和虚拟机的最小权限。

## 本机构建归档

完成三个平台及独立 Windows 自检的构建后运行 `scripts/package-local.sh`。包在 `releases/<版本>`。脚本只拷贝清单内的程序与说明，分别制作 Mac 桌面、Mac CLI、Windows 桌面、Windows 自检及两个 Linux 归档。核对离线链接、正式和测试程序的分离、Mac 签名与命令行文件后生成 `SHA256SUMS`。目标已存在时可提供新的后缀，如 `scripts/package-local.sh verify`。构建包、调试截图、文献、数据库和机器日志由 Git 忽略。

详细验收见[测试策略](docs/TEST_STRATEGY.md)和[本版结果](docs/VALIDATION.md)。遇到环境故障先区分 Vite、Swift、Rust 以及打包阶段。若需重建依赖，先保留锁文件，在独立工作树执行 `scripts/dev npm ci --offline --no-fund --no-audit`。

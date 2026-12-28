# 构建与测试

## Adatom 0.9.2 双平台构建

普通用户见 [Mac](MACOS.md) 和 [Windows](WINDOWS.md)。从源码构建需要 Git、Node.js 24、npm（使用 package-lock.json）、rustup 及 Rust 1.101.0 的 rustfmt 和 Clippy。包装和测试用 CPython 3.11 以上，CI 使用 3.13，不需要第三方 Python 包。

- macOS 需要 Apple 芯片 Mac、Xcode 和命令行工具。完整系统翻译和 Apple 模型使用 Xcode 26 的 SDK。若机器上有多个版本，请通过 DEVELOPER_DIR 为此构建选择。
- Windows 需要 64 位 Windows、MSVC C++ 桌面开发组件、Windows SDK、WebView2 和 Inno Setup 6.3 以上。使用原生 PowerShell 或开发者终端，在本地短路径目录构建。Windows 的构建、界面验收和安装测试不依赖 WSL。

```sh
npm ci
rustup toolchain install 1.101.0 --profile minimal --component rustfmt --component clippy
python scripts/verify.py --skip-gui
python scripts/verify.py --package
```

Mac 可把 python 替换为 python3。已有项目级工具时，先加载本仓库的环境。安装依赖和首次构建需要联网。上述第一项验证只跑单元测试和编译检查，第二项包括原生窗口验收和打包。单独执行 `npm run qa` 启动隔离的临时测试桌面。具备系统资源、语言包和可信 TeX 环境的 Mac 可另跑 `scripts/dev npm run qa -- --full --views`。截图只存在本机 .tools 目录。不应设置个人资料路径或 API 密钥。每次构建使用新的输出目录，例 `python scripts/verify.py --package --out out/recheck`。默认产物在 out/macos 或 out/windows，安装与卸载的静默测试只允许全新的 GitHub 托管 Windows 运行器执行。

测试脚本清理 QA 环境变量，验证包在真实桌面显示，检查 DMG 拷贝、Windows ZIP 文件清单和 SHA-256。发布流程及权限见[版本发布](RELEASE.md)。

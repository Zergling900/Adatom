# Adatom 在 Windows 上的安装与升级

点右上角的 × 会收起窗口。左键点击系统托盘图标可返回，右键点击可选择「退出 Adatom」。若找不到图标，请先查看任务栏右侧的隐藏图标，或再次从开始菜单打开。 在「[object Object]」中可以检查更新。

适用 Windows 11 x64。安装包的运行依赖为微软 Edge WebView2 Runtime。普通使用无需安装 Node.js、Rust、Python 或开发套件。模型为可选项。安装包可从 GitHub 发行页的 Assets 下载。

## 安装

以下用 0.9.5 的文件名举例，下载时请以发行页实际提供的版本为准。

1. 从[发行页](https://github.com/Zergling900/Adatom/releases)选择 `Adatom-0.9.5-windows-x64-setup.exe`，或接收所有者提供的同名文件和对应的 .sha256。先核对来源，使用 PowerShell 的 `Get-FileHash .\Adatom-0.9.5-windows-x64-setup.exe -Algorithm SHA256` 与可信渠道的摘要比对。文件未做 Authenticode 签名，遵守电脑的安全策略。
2. 完整退出旧版。运行安装程序，在开始菜单找到 Adatom。安装目录是 `%LOCALAPPDATA%\Programs\Adatom`，仅为当前用户安装。没有 WebView2 时，从[微软官网下载](https://developer.microsoft.com/microsoft-edge/webview2/)与系统相符的 Evergreen Runtime。
3. 也可将 `Adatom-0.9.5-windows-x64.zip` 完整解压到本机新目录，打开 `Adatom.exe`。不要在压缩文件查看器内运行。ZIP 版与安装版共用同一份个人数据，不能用两个程序同时编辑。
4. 初次打开可离线导入一篇测试 PDF，写一条笔记。更换字体后完整退出，再打开确认保留。缩放过大时先最大化窗口，并在「字体与字号」恢复默认。

## 退出、备份、卸载

- 退出应用后，在资源管理器地址栏粘贴 `%APPDATA%\io.github.zergling900.adatom`。将整个目录复制到一个带日期的本机备份目录。不能只复制正在使用的数据库。外接的写作项目请单独备份。个人同步只涵盖主动选择的内容。
- 可通过「设置 → 应用 → 已安装的应用」卸载。卸载器只管理安装的程序，保留文献库。更新沿用相同应用标识，直接安装经过校验的新版本即可。数据库版本有变化时，回退须使用对应版本的备份。

## 可选本机客户端

安装并在官方客户端完成登录，随后重新打开 Adatom。优先使用已验证来源的原生 `codex.exe`、`claude.exe` 或 `agy.exe`。应用查找用户常见安装目录、npm 的 Codex 原生二进制和绝对 PATH 目录。如果只找到 .cmd 或 PowerShell 别名，可在系统的用户环境变量中将 `ADATOM_CODEX`、`ADATOM_CLAUDE` 或 `ADATOM_AGY` 设为对应 .exe 的完整路径。不加参数或引号。错误路径将停用该通道。无需配置全部客户端。各厂商的登录、地区、订阅、模型与服务状态各自独立。

Windows 的整库检索、PDF 阅读、笔记、引用、编辑和自定义模型无需 Apple 系统服务。英文 OCR 可另装 Tesseract 至 `%ProgramFiles%\\Tesseract-OCR`。TeX 预览需要系统路径中的 TeX Live 等可信工具集，建议使用完整发行版。Windows 不提供 Mac 的 Apple 模型、系统离线翻译或 Apple 编译沙箱。仅编译可信来源的项目。

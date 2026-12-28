# Adatom 在 Mac 上的安装与升级

点左上角的红色按钮会收起窗口。左键点击菜单栏图标可返回，右键可打开菜单。完整退出请按 ⌘Q 或使用「退出 Adatom」。 在「[object Object]」中可以检查更新。

支持 Apple 芯片 Mac，目标系统为 macOS 13 或更新版本。系统提供 WKWebView。普通使用无需编程环境、模型账号或联网登录。

以下用 0.9.5 的文件名举例，下载时请以发行页实际提供的版本为准。

1. 获取 [Adatom 发行包](https://github.com/Zergling900/Adatom/releases) `Adatom-0.9.5-macos-arm64.dmg` 和同名 .sha256。使用 `shasum -a 256` 核对来源和摘要。应用目前仅有本机临时签名，未做 Developer ID 签名和公证。请保留系统的安全策略。
2. 更新前先完整退出旧版，在访达中按 ⌘⇧G，前往 `~/Library/Application Support/io.github.zergling900.adatom`，复制整个目录备份。单独选择的外部写作目录需要另行备份。
3. 打开磁盘映像，将 Adatom.app 拖到「应用程序」或当前用户的「应用程序」。推出映像后，从安装位置启动。请勿让本机的多个副本同时写入同一个文献库。
4. 点击工具栏的设置，在「文献库设置」打开「字体与字号」。系统翻译和 Apple 端侧模型需要受支持的系统、设备、语言和已安装资源。本地选项不会随程序文件一起分发。

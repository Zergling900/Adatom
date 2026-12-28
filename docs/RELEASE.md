# Adatom 下载、校验与发布

在[最新发行版](https://github.com/Zergling900/Adatom/releases/latest)的 **Assets** 中下载 [Mac](MACOS.md) 或 [Windows](WINDOWS.md) 应用和对应的 `.sha256` 文件。分享时直接转发发行页链接，不要发送自己的文献库、同步目录或开发目录。

[桌面测试](../.github/workflows/ci.yml)检查主分支。[自动发版](../.github/workflows/release.yml)仅接受 Zergling900/Adatom 原仓库中版本匹配且在主分支通过测试的标签。

## 自动发布流程

1. 从干净的 main 建立工作分支。更新 package.json、Cargo.toml、对应锁文件、tauri.conf.json 和 Mac 构建号。更新版本记录与指南。只提交工程文件。构建产物、个人数据、日志、本机字体、客户端与密钥必须留在仓库外。
2. 原生运行 `python scripts/verify.py --package`。提交前检查索引和历史，运行 `python scripts/check-publication.py --all`。检查 .github/workflows 的改动。main 和 PR 在 macos-15、windows-2025 上执行验证。测试环境不需要任何供应商账号。只有推送版本的构建产物会暂存七天。
3. 两边通过后，发布维护者核对主分支提交与版本，为该次提交创建并推送精确匹配的 vX.Y.Z 附注标签。保留已发布的不可变版本，修复应使用新版本。普通 main 推送不会创建 Release。
4. 校验 Adatom 原仓库的名称、编号、公开状态与标签。流程从相同提交、相同工作流的成功 main 测试提取两个安装包集合。缺少任一平台或产物过期时停止。先在 main 重新运行验收作业，再重试发布。只有最终发布作业获得 contents 写权限，使用 GitHub 临时令牌。不会改变仓库可见性或联系其他服务。
5. 流程检查六个文件和所有摘要，将附件添加到私有草稿，重新下载逐字节校验后再发布。若草稿刚创建尚不可见，流程只重试读取。异常中断后，核对日志、草稿标记和附件，可重试未完成的作业，不覆盖同名不同内容的附件或其他草稿。
6. 下载 DMG、Windows 用户安装程序、Windows ZIP 和对应摘要，按平台说明测试。Mac 使用临时签名，Windows 未签名。发布前另行确认源码许可、资产来源、第三方声明、历史隐私和代码签名。

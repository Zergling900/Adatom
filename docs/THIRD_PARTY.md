# Adatom 的第三方许可与源码

[MIT 许可证](../LICENSE)覆盖 Adatom 的原创部分。第三方组件保留原作者署名和各自条款。使用或转发整套应用时，请一并保留安装包中的 `Third-party notices.txt`。

## 引文排版

Adatom 通过 `@citation-js/plugin-csl` 使用 Frank Bennett 的 **citeproc-js**。目前[锁文件](../package-lock.json)固定为 npm 包 `citeproc` 2.5.0。此版本的 [上游许可声明](https://unpkg.com/citeproc@2.5.0/LICENSE)和源文件头提供两种授权选择。Adatom 选用 [Common Public Attribution License 1.0](licenses/CPAL-1.0.txt) 分发这个组件。原作者的授权选项保持不变。

- 原作者署名为 `Copyright (c) 2009-2019 Frank Bennett`。
- [下载该版本的完整源码包](https://registry.npmjs.org/citeproc/-/citeproc-2.5.0.tgz)后，可在 `package/citeproc_commonjs.js` 查阅源码，在 `package/LICENSE` 查阅上游声明。
- [上游项目](https://github.com/zotero/citeproc-js)提供引擎的开发资料。核对当前二进制所含版本时请以对应版本的源码包为准。

### 已发布版本的补充说明

v0.9.0、v0.9.1 和 v0.9.3 的 Mac 和 Windows 发行包均使用上述引擎版本。包中已有原作者声明。请将本页、[CPAL 1.0 全文](licenses/CPAL-1.0.txt)和[对应源码](https://registry.npmjs.org/citeproc/-/citeproc-2.5.0.tgz)的获取说明与这些旧包一同保留。各版的 `package-lock.json` 记录了 npm 下载地址和完整性摘要。

## 引用样式与语言资源

[Citation.js 的 CSL 插件 0.9.0](https://registry.npmjs.org/@citation-js/plugin-csl/-/plugin-csl-0.9.0.tgz) 的代码采用 MIT。其中 `lib-mjs/styles.json` 与 `lib-mjs/locales.json` 的样式及翻译另按 [CC BY-SA 3.0](https://creativecommons.org/licenses/by-sa/3.0/) 提供。Adatom 使用上游提供的资源。若改编后再分发这些资源，请注明修改并遵守相同方式共享条款。

| 资源 | 上游署名 |
| --- | --- |
| [APA 7](https://www.zotero.org/styles/apa) | Brenton M. Wiernik、Andrew Dunning |
| [NLM/Vancouver](https://www.zotero.org/styles/nlm-citation-sequence) | Michael Berkowitz、Andrew Dunning，贡献者 Petr Hlustik、Sebastian Karcher、Charles Parnot、Sean Takats |
| [Cite Them Right 12](https://www.zotero.org/styles/harvard-cite-them-right) | Patrick O'Brien |
| en-US | Andrew Dunning、Sebastian Karcher、Rintze M. Zelle、Denis Meier、Brenton M. Wiernik |
| nl-NL | Rintze M. Zelle、K. Avonts |
| fr-FR | Grégoire Colly、Collectif Zotero francophone |
| de-DE | Till A. Heilmann、Ulrich、Rintze M. Zelle、Sebastian Karcher、jakov、Patrick O'Brien、Nicolas Chachereau |
| es-ES | javimat |

## 其他依赖与再分发

[PDF.js 6.5.438 原始包](https://registry.npmjs.org/pdfjs-dist/-/pdfjs-dist-6.5.438.tgz) 的 `cmaps`、`standard_fonts`、`wasm`、`iccs` 目录各有独立声明。字体、字符映射、解码器和颜色配置沿用各自条款。

[构建脚本](../scripts/notices.py)按目标平台收集已安装的前端包和 Rust 依赖的声明，也会列出部分构建期依赖。前端版本见 [package-lock.json](../package-lock.json)，Rust 版本见 [Cargo.lock](../Cargo.lock)。可以按包名和版本在 [npm](https://www.npmjs.com/) 或 [crates.io](https://crates.io/) 下载对应源码。声明文件另列出 MPL 2.0 组件的版本链接。

更换或修改依赖后，请重新核对上游授权、随附资源和源代码提供方式。文献、附件和用户提供的字体须另行确认使用及传播权限。

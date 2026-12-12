# Paper Reader · DeepSeek Harness 论文阅读器

在 DeepSeek Harness（DSH）里读论文、教材和技术文档。选中术语就能翻译并批注，框选图表可以直接问 AI，点击回答里的页码就能回到原文核对证据。

*An AI-assisted PDF reader for DeepSeek Harness with annotations, contextual translation, clickable citations and Markdown export.*

**[下载 Windows x64 安装包](https://github.com/wd-Su/paper-reader-dsh/releases/download/paper-reader-dsh-v0.18.0/paper-reader-dsh-0.18.0-win32-x64.zip)**　·　[安装步骤](#安装与试用)　·　[使用手册](plugins/paper-reader-dsh/README.md)　·　[所有版本](https://github.com/wd-Su/paper-reader-dsh/releases)

![在 PDF 中选中 retrieval practice，浮动工具栏提供翻译、高亮和提问，右侧笔记按页记录证据与疑问](plugins/paper-reader-dsh/docs/reading.png)

## 主要功能

| 场景 | 可以做什么 |
| --- | --- |
| 阅读长文 | 打开 PDF、Markdown 和 TXT，切换单页或连续滚动，用可折叠目录、缩略图和全文搜索定位，重开时恢复阅读位置。 |
| 标记原文 | 高亮、划直线或波浪线，添加便利贴、透明文本框和手绘笔记。自定义颜色、分类和标签，保存常用样式，支持撤销与重做。 |
| 翻译与复习 | 按语境翻译单词或短句，查看可用音标。译文自动进入本地词库，保留原句和出处。跨论文查词、复用历史释义、标记已掌握或导出 CSV。 |
| 问 AI 与核对引文 | 将选文或截图交给 DSH 智能体或快速问答，查看带 Markdown 和 LaTeX 公式的回答。点击页码核对原文，再返回提问页。 |
| 整理书库 | 在列表和封面网格间切换，按收藏、文件夹、标签和阅读状态筛选。通过「阅读资产」跨文档查找批注与问答。 |
| 导出与备份 | 导出带批注的 PDF、Markdown 笔记和单篇备份。阅读总结按分类汇集观点、证据、疑问、词汇与收藏问答，可复制到 Obsidian。 |

## 安装与试用

**只需安装论文阅读器。** 论文内翻译、DSH 聊天划词翻译和本地词库都已内置。

1. 从 [最新正式版](https://github.com/wd-Su/paper-reader-dsh/releases/latest) 下载文件名以 `-win32-x64.zip` 结尾的安装包，完整解压到长期保留的目录。Windows x64 包已包含运行依赖。
2. 打开 DSH 桌面端的 **插件 → 添加插件**，选择直接包含 `package.json` 的 `paper-reader-dsh` 文件夹。
3. 应用更改，完全退出并重新打开 DSH。点击左侧 **论文阅读 → 打开阅读示例**，即可试用批注和笔记。

翻译和问答需要先在 DSH 配置模型。框选图片提问需要支持图像输入的模型。[源码和 TGZ 安装说明](plugins/paper-reader-dsh/README.md#启用)

## 如何核对论文中的实验结果

看首页截图里的表 2。如果 AI 说「一周后，检索练习组平均多记住了 4.3 个单词」，这个数字是怎么算出来的？

1. 选中术语 `retrieval practice`，点 **翻译 → 翻译并批注**。原文会出现波浪线和带 `#翻译` 的笔记。下次在另一篇论文里遇到它，可以直接查看已保存的释义。
2. 用 **框选到对话** 选中表格，问「两组一周后的成绩相差多少？请列出计算过程并标明页码。」点回答中的页码，回到表 2 的 **After one week** 一列，核对 `13.4 − 9.1 = 4.3`。
3. 把值得保留的回答收藏到笔记。用 **多选提问** 把几条笔记合成一份可编辑的提问草稿，或打开 **更多操作 → 阅读总结** 导出 Markdown。

如果回答还给出了逐字引文，点击页码时，阅读器会尝试定位原句。只有该页存在唯一匹配时才会高亮，其他情况仍可跳到引用页手动核对。

<details>
<summary>查看阅读总结与 Markdown 导出界面</summary>

![按分类整理原文、疑问与收藏问答，可回到出处页或下载 Markdown](plugins/paper-reader-dsh/docs/summary.png)

</details>

<details>
<summary>查看书库网格与暖纸专注模式</summary>

![书库封面网格、收藏和阅读状态](plugins/paper-reader-dsh/docs/library.png)

![暖纸专注模式下的 PDF 正文](plugins/paper-reader-dsh/docs/focus.png)

</details>

## 多级文件夹预览

**本地预览版 v0.19.0-rc.1，尚未发布。** 当前正式版 v0.18.0 支持按文件夹筛选。预览版增加了可展开的目录树，可以把教材放进 `Book`，把论文按 `Paper / 机器学习 / 图表示学习` 归档，直接拖动单篇文献，也可以批量归档或移动整个项目文件夹。

<details>
<summary>查看预览版的项目目录与文献列表</summary>

![左侧按 Book、Paper 和研究项目分层，右侧显示子文件夹和文献](plugins/paper-reader-dsh/docs/folders.png)

</details>

## 数据与兼容性

- **本地保存。** Windows 书库默认位于 `%LOCALAPPDATA%\PaperReaderDSH`，可用 `PAPER_READER_HOME` 修改。词库默认写入 DSH 用户目录的 `wordbook/entries`，可在 `paper-reader/wordbook.json` 中设置 `storageDir`。[词库设置](plugins/paper-reader-dsh/README.md#设置词库保存位置) · [备份与迁移](plugins/paper-reader-dsh/README.md#保存备份与迁移)
- **模型使用。** 阅读、手写批注和整理阅读总结可以在本机完成。翻译或提问时，相关选文、上下文或附件会交给所配置的模型处理。
- **扫描件。** 纯图片 PDF 可以阅读、手写和框选提问。划词与全文搜索需要文字层，纯扫描件请先做 OCR。
- **独立翻译插件。** 只想在 DSH 聊天中划词翻译时，可单独安装 [划词翻译词库](plugins/dsh-wordbook/README.md)。两款插件同时启用时，独立插件处理聊天区翻译，阅读器处理论文内翻译。

## 开发与版本

<details>
<summary>本地构建、测试与打包</summary>

使用 Node.js 22.13 或更新版本，在仓库根目录运行以下命令。

```powershell
npm ci --prefix plugins/paper-reader-dsh
npm run build --prefix plugins/paper-reader-dsh
npm test
```

从 DSH 添加 `plugins/paper-reader-dsh` 目录。修改阅读器客户端后重新构建，应用更改并重启 DSH。`npm test` 运行两个插件的 Node 测试。装好桌面测试环境后，可在阅读器目录运行 `python test/native-wordbook.py` 验证单独安装和双插件翻译。

本地打包还需要 Python 3.12 或更新版本。运行 `npm run release:local`，在 `output/v<版本号>/` 生成 TGZ 和 SHA-256 校验清单。Windows x64 环境还会生成带运行依赖的 ZIP。

[开发交接](plugins/paper-reader-dsh/开发交接.md) · [GitHub 发布指南](docs/github-release.md)

</details>

两款插件分别维护版本号。以下是论文阅读器的正式版更新记录。

| 版本 | 主要更新 |
| --- | --- |
| [v0.18.0](docs/releases/paper-reader-dsh-v0.18.0.md) | AI 引文定位、跨论文生词复习、阅读总结 |
| [v0.17.0](docs/releases/paper-reader-dsh-v0.17.0.md) | 连续阅读、批注撤销、全局词库 |
| [v0.16.0](docs/releases/paper-reader-dsh-v0.16.0.md) | 专注模式、书库网格、浮动翻译 |

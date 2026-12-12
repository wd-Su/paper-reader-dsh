# DeepSeek Harness 论文阅读与划词翻译

在 DeepSeek Harness 里管理论文、划词翻译、做批注和核对 AI 回答中的引文。书库和词库保存在本机。**只需安装论文阅读器**，即可同时使用论文内翻译和聊天划词翻译。

![论文阅读器的浮动选词栏和右侧笔记](plugins/paper-reader-dsh/docs/reading.png)

## 下载与安装

在仓库的 [Releases](https://github.com/wd-Su/paper-reader-dsh/releases) 页面找到论文阅读器的最新版本。

1. Windows x64 用户下载 `paper-reader-dsh-0.18.0-win32-x64.zip`，解压到一个准备长期保留的本地目录。此包包含运行依赖。
2. 打开 DSH 桌面端的 **插件 → 添加插件**，选择解压后直接包含 `package.json` 的 `paper-reader-dsh` 目录。
3. 应用更改并完整退出、重新打开 DSH。点左侧 **论文阅读 → 打开阅读示例** 试用。翻译和问答需要先在 DSH 配置可用模型。

源代码安装和 `.tgz` 安装见[阅读器说明](plugins/paper-reader-dsh/README.md#启用)。GitHub 自动生成的 **Source code** 压缩包仅包含仓库源码。升级前建议先备份重要论文及词库。

## 两个插件如何选择

| 插件 | DSH 包名 | 用途 |
| --- | --- | --- |
| [论文阅读](plugins/paper-reader-dsh/README.md) | `paper-reader-dsh` | 阅读和批注论文，划词翻译并保存到本地词库，使用阅读问答，导出含笔记的文件。 |
| [划词翻译词库](plugins/dsh-wordbook/README.md) | `@local/dsh-wordbook` | 在 DSH 内按上下文翻译选文，把译文和出处追加到本地 JSONL 词库。 |

## 阅读体验

- 点击 AI 回答中的页码核对原文。逐字引文在该页只有一处匹配时，阅读器会滚动到原句并短暂高亮。
- 选词即可查看以前在论文里查过的释义，可直接批注或标记已掌握。支持从一条或多条笔记追问。
- 在「更多操作 → 阅读总结」中按分类回顾本篇笔记、词汇和收藏问答，可复制或下载 Markdown。

![按分类整理笔记、词汇与问答的阅读总结](plugins/paper-reader-dsh/docs/summary.png)

## 阅读与批注

- 在「更多操作」中切换单页和连续滚动。用缩略图找图表，悬停查看批注，按 Ctrl+Z 撤销误操作。
- 书库的「我的词库」可跨论文搜索、回到原页并导出 CSV。
- 在列表和封面网格间切换，通过收藏、文件夹、论文标签和阅读状态查找论文。
- 用 **专注** 收起工具和侧栏。精读与专注可分别记住浅色、暖纸或深色主题。可在工具菜单中固定常用操作。
- 选中文字后直接翻译、高亮或问 AI。侧栏支持按页筛选笔记、搜索本篇词库和跳回原文。
- 可在原文添加波浪线、便利贴、透明文本框和手绘笔记，导出带批注的 PDF、Markdown 笔记和单篇备份。

![书库网格与收藏](plugins/paper-reader-dsh/docs/library.png)

## 本地开发

在仓库根目录运行以下命令。需要 Node.js 22.13 或更新版本；翻译插件使用 DSH 提供的运行环境。

```powershell
npm ci --prefix plugins/paper-reader-dsh
npm run build --prefix plugins/paper-reader-dsh
npm test
```

在 DSH 桌面端打开 **插件 → 添加插件**，选择 `plugins/paper-reader-dsh` 即可使用阅读、翻译与词库。只需要独立聊天词库的用户也可选择 `plugins/dsh-wordbook`。应用更改后完整退出并重新打开 DSH。修改阅读器 `dsh/client.js` 或 `dsh/translation-card.js` 后，重新运行上面的构建命令。

## 翻译与词库

- 阅读器从 0.15.0 起内置翻译服务、词卡与本地词库。在论文里右击选文，点 **翻译** 会自动收词。在词卡中点 **翻译并批注**，把当前译文和可用读音加入原文。点 **手写翻译批注** 可以自行填写释义。
- 单装阅读器也支持 DSH 聊天选词。已启用旧的独立词库时，它继续处理聊天区的翻译，论文词卡由阅读器处理。

## 数据与版本

论文书库默认在 Windows 的 `%LOCALAPPDATA%\PaperReaderDSH` 中，可用 `PAPER_READER_HOME` 指定其他位置。翻译词库默认写入 DSH 用户目录的 `wordbook/entries`，个人配置在同一用户目录的 `paper-reader/wordbook.json`。已有词库可将 `storageDir` 设为原来直接包含 `entries` 的目录。[阅读器词库配置](plugins/paper-reader-dsh/README.md#设置词库保存位置)

根目录的 `npm test` 运行两个包的 Node 测试。安装好 DSH 桌面版、Python 和桌面测试依赖后，在阅读器包下运行 `python test/native-wordbook.py` 可验证独立阅读与双插件翻译；测试使用临时书库与词库。修改阅读器交互、PDF 导出或分类模型时，按[开发交接](plugins/paper-reader-dsh/开发交接.md)运行相应专项。

## 打包与发布

在已安装项目依赖的环境下运行 `npm run release:local`，需要 Python 3.12+。此命令重新构建客户端，并在 `output/v0.18.0/` 生成版本化的 `.tgz` 和 SHA-256 校验清单。在 Windows x64 的 Node.js 环境下还会生成内含生产依赖的 ZIP。该命令仅在本地打包。

详见 [GitHub 发布指南](docs/github-release.md)。两款插件单独维护版本号，本次发布只包含阅读器。

| 阅读器版本 | 更新内容 |
| --- | --- |
| [v0.18.0](docs/releases/paper-reader-dsh-v0.18.0.md) | 引文定位、生词复习、阅读总结 |
| [v0.17.0](docs/releases/paper-reader-dsh-v0.17.0.md) | 连续阅读、批注撤销、全局词库 |
| [v0.16.0](docs/releases/paper-reader-dsh-v0.16.0.md) | 专注模式、全新书库、浮动翻译 |

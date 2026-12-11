# DeepSeek Harness 插件

本仓库维护两款可以单独安装的 DSH 插件。包名和版本分别在各自目录的 `package.json` 中维护。

| 插件 | DSH 包名 | 用途 |
| --- | --- | --- |
| [论文阅读](plugins/paper-reader-dsh/README.md) | `paper-reader-dsh` | 阅读和批注论文，划词翻译并保存到本地词库，使用阅读问答，导出含笔记的文件。 |
| [划词翻译词库](plugins/dsh-wordbook/README.md) | `@local/dsh-wordbook` | 在 DSH 内按上下文翻译选文，把译文和出处追加到本地 JSONL 词库。 |

## 安装与本地开发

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

发布阅读器时，在 `plugins/paper-reader-dsh` 运行 `npm pack` 生成版本化的 `.tgz`。此命令会先构建桌面客户端。可将该压缩包作为仓库 Release 的附件。包内自带翻译模块和默认配置模板，个人词库和设置位于用户目录。仓库使用 `main` 分支。

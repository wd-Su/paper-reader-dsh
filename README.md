# DeepSeek Harness 插件

本仓库维护两款可以单独安装的 DSH 插件。包名和版本分别在各自目录的 `package.json` 中维护。

| 插件 | DSH 包名 | 用途 |
| --- | --- | --- |
| [论文阅读](plugins/paper-reader-dsh/README.md) | `paper-reader-dsh` | 阅读 PDF、Markdown 和 TXT，管理批注、手绘与阅读问答，导出含笔记的文件。 |
| [划词翻译词库](plugins/dsh-wordbook/README.md) | `@local/dsh-wordbook` | 在 DSH 内按上下文翻译选文，把译文和出处追加到本地 JSONL 词库。 |

## 安装与本地开发

在仓库根目录运行以下命令。需要 Node.js 22.13 或更新版本；翻译插件使用 DSH 提供的运行环境。

```powershell
npm ci --prefix plugins/paper-reader-dsh
npm test
```

在 DSH 桌面端打开 **插件 → 添加插件**，选择要启用的包目录。阅读器选 `plugins/paper-reader-dsh`，词库选 `plugins/dsh-wordbook`。两款都需要时分别添加。应用更改并完整退出、重新打开 DSH。在本地目录安装模式下，之后直接在这些目录中修改源码，重开 DSH 即可验收。

## 选文翻译如何联用

- **翻译并批注** 需要论文阅读器 0.13.0 和划词翻译词库 0.3.0 或更新版本。选中原文点一次，词库按上下文翻译，阅读器把译文和模型提供的读音写入该处的波浪线批注，并加上 `#翻译` 标签。
- **手写翻译批注** 可以只用阅读器。读者自行输入译文，阅读器将批注留在原文旁。这个操作可离线使用。
- **翻译** 由词库完成。阅读器交给它选文、附近原文、论文题名和页码，词库负责模型调用、翻译卡片和词条存储；词库也可在 DSH 聊天中独立使用。
- 两端通过浏览器事件联动。`dsh-wordbook:translate-selection` 打开词卡，`dsh-wordbook:translate-for-note` 将译文和读音返回给阅读器。词库调用 `preventDefault()` 接收请求；自动批注另通过 `respondWith` 返回结果。修改联动协议时，请在同一提交中更新两端及联动测试。

## 数据与版本

论文书库默认在 Windows 的 `%LOCALAPPDATA%\PaperReaderDSH` 中，可用 `PAPER_READER_HOME` 指定其他位置。翻译词库默认写入 DSH 用户目录的 `wordbook/entries`，已有词库可以用 profile 中的 `storageDir` 指回原位置。两种数据各自独立于 Git 工作区。[词库存储配置](plugins/dsh-wordbook/README.md)

根目录的 `npm test` 运行两个包的 Node 测试。安装好 DSH 桌面版、Python 和桌面测试依赖后，在阅读器包下运行 `python test/native-wordbook.py` 可验证独立阅读与双插件翻译；测试使用临时书库与词库。修改阅读器交互、PDF 导出或分类模型时，按[开发交接](plugins/paper-reader-dsh/开发交接.md)运行相应专项。

发布更新时，调整发生变更的插件版本。阅读器同时更新包锁中的根包版本，词库版本与词条来源中的版本保持一致。仓库使用 `main` 分支。

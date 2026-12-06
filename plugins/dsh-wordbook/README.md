# 划词翻译词库

在 DSH 中选中文字，点击「翻译」，即可查看译文、音标和语境说明。每次成功的新翻译都会写入本地 JSONL 文件。如果同时安装论文阅读器，词条还会记录论文题名、页码和附近原文。

## 安装与使用

1. 在 DSH 的插件管理中添加本目录 `plugins/dsh-wordbook`，启用「划词翻译词库」并重新打开 DSH。安装包名为 `@local/dsh-wordbook`。
2. 在 DSH 中配置可用的文本模型。插件默认使用当前 profile 的默认模型，也支持指定服务商和模型。
3. 选中聊天中的单词或短句，在选区内点右键，选择「翻译」。右上角卡片会显示结果，底部「已记录」可查看词条的保存路径。

要在论文中取词，可在同一 profile 添加并启用[论文阅读器](../paper-reader-dsh/README.md)。在 PDF 文字层、Markdown 或 TXT 中选词后，点击选区工具栏或右键菜单中的「翻译」即可。阅读器的「翻译批注」用于手写译文，会保存在该篇论文的阅读笔记中。

## 词库目录与迁移

默认词库位于当前用户的 `.dsh/wordbook` 目录。如果设置了 `DSH_HOME`，默认目录为 `<DSH_HOME>/wordbook`。每条记录按本地日期追加到 `entries/YYYY-MM/YYYY-MM-DD.jsonl`。

升级时若要继续使用已有数据，请在使用该插件的 profile 中将 `wordbook.config.storageDir` 指向原词库根目录，即直接包含 `entries` 的目录。显式配置优先于默认目录。迁移到另一台电脑时，可复制整个词库目录，再在新 profile 指定其位置。[配置示例和记录字段](docs/DETAIL.md)

## 验证

在插件目录运行 `npm test` 可验证临时目录写入、缓存及论文来源记录。仓库内的桌面联动测试使用本地模拟模型，覆盖单独安装阅读器和同时安装这两个插件。[联动测试](../paper-reader-dsh/test/native-wordbook.py)

# 划词翻译词库使用说明

## 翻译选区

在 DSH 聊天中拖选文字，在选区内点右键并选择「翻译」。在支持选文的其他 DSH 页面上，也可以从右键菜单发起翻译。点击后，插件将选文、附近文字和来源信息交给 DSH 配置的模型。

右上角卡片显示译文及语境说明。单词或短语可能附带模型给出的英式 IPA 或拼音。卡片中的「复制译文」可复制结果，「朗读」用系统可用的语音读出原文，「重新翻译」会请求新的译文并追加记录。按 Esc 或点关闭按钮即可回到原页面。

同时启用论文阅读器时，可在选区工具栏点「翻译」查看词卡，或点「翻译并批注」把译文和可用的音标或拼音写入论文。两种操作都会使用当前页附近的原文、论文题名和带页码的书库地址。扫描 PDF 需要可选文字层才能使用划词翻译。

## 指定保存目录与模型

打开当前 DSH profile 的 `cordis.patch.yml`，添加下列顶层配置项。已有 `id: wordbook` 时，编辑该项中的 `config`。在 DSH 桌面端通常是 DSH 用户目录下的 `profiles/desktop/cordis.patch.yml`。保存后重新打开 DSH。

```yaml
- id: wordbook
  name: '@local/dsh-wordbook'
  config:
    # storageDir: '将这一项改为词库根目录的绝对路径'
    # provider: 'DSH 中已配置的服务商 ID'
    # model: '该服务商下的模型 ID'
    targetLanguage: auto
    maxChars: 4000
    maxTokens: 1200
    timeoutMs: 60000
    cacheMinutes: 10
```

省略 `storageDir` 时，插件将新词条写入 `<DSH_HOME>/wordbook`。`DSH_HOME` 默认是当前用户目录下的 `.dsh`。配置已有词库时，`storageDir` 指向包含 `entries` 的目录。配置生效后的下一次新翻译会追加到对应日期文件。

`provider` 和 `model` 同时指定时，使用该路由。省略时读取当前 profile 的默认模型，若宿主未提供默认路由则尝试 `deepseek-official/deepseek-flash`。模型凭据由 DSH 管理。`targetLanguage: auto` 对中文选文请求英译，对其他选文请求简体中文译文。也可固定为 `en`、`zh-Hans` 等语言标签。

## 本地数据

记录使用 UTF-8，每行一个 JSON 对象，文件路径为 `<storageDir>/entries/YYYY-MM/YYYY-MM-DD.jsonl`。复制 `entries` 目录即可备份已有记录。日文件可以直接交给支持 JSONL 的脚本或数据处理工具读取。

| 字段 | 含义 |
| --- | --- |
| `schema`、`schemaVersion` | 格式标识 `dsh.wordbook.entry` 和格式版本 `1` |
| `id`、`createdAt` | 词条 ID，以及含本地时区偏移的写入时间 |
| `text`、`textRaw`、`kind` | 规范化选文、可选的规范化前文字，以及单词、短语、句子或段落类型 |
| `language`、`targetLanguage`、`translation` | 源语言、目标语言和译文 |
| `phonetic`、`background` | 音标或拼音，以及语境说明。缺失时为 `null` |
| `context` | 附近文字 `snippet`、页面题名 `pageTitle` 和页面地址 `pagePath`。论文地址采用 `paper-reader://document/<文档 ID>#page=<页码>` |
| `model`、`stats`、`origin` | 模型路由、选文计数、插件版本及来源。来源 `surface` 取 `paper-reader` 或 `web-ui` |

默认 10 分钟内，同一目标语言的重复选词会复用内存缓存。论文选词还按页和上下文区分，便于保留一词多义。缓存命中时直接显示已保存的记录。点击「重新翻译」会跳过缓存。[安装与迁移说明](../README.md)

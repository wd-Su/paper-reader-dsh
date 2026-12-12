# 在 GitHub 发布论文阅读器

本仓库有两个独立版本的插件。阅读器使用 `paper-reader-dsh-v版本号` 标签，独立翻译插件可使用 `dsh-wordbook-v版本号`。本次发布阅读器 0.18.0。

本项目的远程为 [wd-Su/paper-reader-dsh](https://github.com/wd-Su/paper-reader-dsh)，SSH 地址为 `git@github.com:wd-Su/paper-reader-dsh.git`。已有仓库直接阅读[后续更新](#后续更新)。

## 第一次建仓

1. 打开 [GitHub 新建仓库](https://github.com/new)，选择你的账户作为 Owner，仓库名填写 `paper-reader-dsh`。
2. **Description** 可复制下面这段。

   > 面向 DeepSeek Harness 的论文阅读与划词翻译插件，支持 PDF、Markdown、手写批注、语境翻译、本地词库、AI 问答与原文跳转。

3. 需要让所有人下载时选 **Public**。希望先检查历史或试发时选 **Private**，检查完再公开。仓库已有 Git 历史、README 和忽略规则，在 GitHub 上保持 **Add README** 关闭，**Add .gitignore** 和 **Add license** 均选 **None**，点击 **Create repository**。项目授权方式可另行决定。
4. 可在仓库首页的 About 中填写 Topics，如 `deepseek-harness`、`pdf-reader`、`annotation`、`translation`、`wordbook`。

## 检查将要公开的内容

在仓库根目录打开 PowerShell。检查提交作者邮箱、个人资料和历史中的文件名。忽略规则只影响尚未跟踪的文件。

```powershell
git status -sb
git remote -v
git log --all --format="%an <%ae>" | Sort-Object -Unique
git log --all --pretty=format: --name-only | Sort-Object -Unique
git tag --list
```

如果不想公开已有提交的邮箱，请先保持仓库私有。可以从 [GitHub 邮箱设置](https://github.com/settings/emails) 获取自己的 noreply 地址，再运行 `git config --local user.email "你的 GitHub noreply 地址"`。这只对之后的新提交生效。公开之前还应处理旧历史，或另建仅含当前源码快照的发布仓库，保留原仓库备查。详见 [GitHub 提交邮箱说明](https://docs.github.com/en/account-and-profile/how-tos/email-preferences/setting-your-commit-email-address)。

## 绑定远程并推送

确认历史适合上传后，在本地仓库根目录运行。输入你的 GitHub 用户名或组织名。如果用了不同的仓库名，请同时修改 URL 中的仓库名。

```powershell
$owner = Read-Host "GitHub 用户名或组织名"
git remote add origin "https://github.com/$owner/paper-reader-dsh.git"
git remote -v
git push -u origin main
git push origin paper-reader-dsh-v0.18.0
```

绑定只需做一次。若已存在 `origin`，请先核对 `git remote -v`。地址正确可跳过添加远程的命令，确认要换地址才执行 `git remote set-url origin "https://github.com/$owner/paper-reader-dsh.git"`。首次 HTTPS 推送可按 Git Credential Manager 的浏览器提示登录。若提示远程已有提交，先检查分支差异，不要强制覆盖。

参考 [GitHub 导入本地仓库](https://docs.github.com/en/migrations/importing-source-code/using-the-command-line-to-import-source-code/adding-locally-hosted-code-to-github) 和 [Git 凭据管理](https://docs.github.com/en/authentication/keeping-your-account-and-data-secure/caching-your-github-credentials-in-git)。

## 发布 v0.18.0

1. 进入 GitHub 仓库的 **Releases**。首次点击 **Create a new release**，以后使用 **Draft a new release**。
2. 在 **Choose a tag** 选择刚推送的 `paper-reader-dsh-v0.18.0`。使用现有标签即可。
3. 在 **Release title** 填写 **论文阅读器 v0.18.0 · AI 原文定位、生词复习与阅读总结**。
4. 在描述框粘贴 [Release 正文](releases/paper-reader-dsh-v0.18.0.md)。在 GitHub 上可打开该文件的 Raw 视图复制 Markdown。
5. 拖入 `output/v0.18.0/` 的三个文件。Windows 用户使用 `paper-reader-dsh-0.18.0-win32-x64.zip`，`paper-reader-dsh-0.18.0.tgz` 供自行安装依赖，`SHA256SUMS.txt` 用来核对下载。
6. 可先 **Save draft** 检查标题、描述及附件。正式发布时不勾选 **Set as a pre-release**，确认无误后点 **Publish release**。发布后复制 Release 页面链接分享给用户。

推送标签不会自动上传附件。本仓库不需要 npm 账号，也不需要执行 `npm publish`。详见 [GitHub 管理 Releases](https://docs.github.com/en/repositories/releasing-projects-on-github/managing-releases-in-a-repository)。

## 后续更新

以下示例以 0.18.1 为例。先完成源码修改，更新 README 和版本对应的发行说明。用 Windows x64 的 Node.js 22.13+、Python 3.12+ 在仓库根目录执行。

```powershell
npm --prefix plugins/paper-reader-dsh version 0.18.1 --no-git-tag-version
npm ci --prefix plugins/paper-reader-dsh
npm run build
npm test
npm run release:local
python plugins/paper-reader-dsh/test/native-release.py
git status -sb
```

最后的桌面测试需要已安装 DSH、Playwright、PyMuPDF 和 psutil。它会在临时目录解压本次 ZIP，检查校验值和源码一致性，并在隔离的 DSH 实例打开示例 PDF。按[开发交接](../plugins/paper-reader-dsh/开发交接.md)补跑受影响的专项。用 `Get-FileHash -Algorithm SHA256 .\output\v0.18.1\*.zip` 可单独核对 ZIP 校验值。确认测试结果和变更清单无误后，只暂存本次需要发布的文件。

```powershell
git add -- README.md plugins/paper-reader-dsh docs/github-release.md docs/releases/paper-reader-dsh-v0.18.1.md
git diff --cached --stat
git diff --cached --check
git commit -m "Release paper-reader-dsh 0.18.1"
git tag -a paper-reader-dsh-v0.18.1 -m "Paper Reader 0.18.1"
git push origin main
git push origin paper-reader-dsh-v0.18.1
```

在 GitHub 选择对应的新标签，再上传新目录中的附件。已发布版本需要修复时，请递增版本号并创建新标签。

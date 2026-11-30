# GitBox · macOS 多仓库与固定原型 Worktree 工作台

双击打开的轻量 macOS 原生外壳（`WKWebView`）+ 零依赖 Node 本地服务，用于统一管理本地主开发仓与固定单目录原型工作区（`xxx-worktrees`）。

## 核心能力

- **项目配对与分组**：自动扫描 `~/Documents`（可在设置中修改），将主开发仓（`xxx`）与原型工作区（`xxx-worktrees`）配对；支持中文业务别名、业务分组、隐藏无关仓、按中文名/仓库名/Jira 号秒搜及一键批量 Fetch。
- **固定单目录原型工作区**：副工作区专门用于查看产品/设计原型分支，始终保持单一固定目录；支持识别旧式多子目录 `xxx-worktrees/`，体检未提交改动后一键清理并改造成单一 worktree，也支持一键初始化缺失的原型工作区。
- **高频 Git 操作与脏工作区护栏**：Fetch、Pull、搜索切换本地/远端分支（原型仓优先置顶 `prd/`、`design/`）、新建分支、查看改动文件与 Diff、Commit & Push（禁止强推与一键合并 `master`）。切分支遇未提交改动时弹窗选择「暂存(Stash)后切换」或「丢弃改动并切换」。
- **多客户端直达与 `test` 环境预览**：一键用 Cursor、VS Code、Antigravity、SourceTree、终端、Finder 打开；自动识别 `package.json` 中的 `test` 环境启动脚本，一键启停并解析本地端口供浏览器打开。

## 构建与运行

前提：macOS 12+，已安装 `git`、`node` 与 Xcode Command Line Tools（`swiftc`）。

```bash
cd git-box
./build-mac.sh
```

构建完成后会在 `git-box/local/` 下生成：
- `git-box/local/GitBox.app`（可直接双击打开，或拖入 `/Applications` / `~/Applications`）
- `git-box/local/GitBox-macOS.zip`（便于备份或分享）

> 注：应用使用本地 ad-hoc 签名（`codesign --force --sign -`）。如首次双击触发 macOS 安全提示，右键点击 `GitBox.app` 选择「打开」即可。

## 开发模式与测试

```bash
# 直接在浏览器调试前端与本地服务（默认 http://127.0.0.1:18920）
node git-box/server/index.mjs

# 运行自动化测试
node --test git-box/tests/*.test.mjs
```

## 本地配置存储

个人配置（扫描目录、中文别名、分组、隐藏列表、自定义启动脚本）保存在：
`~/Library/Application Support/git-box/config.json`，不会写入或污染任何业务仓库。

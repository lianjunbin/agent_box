# GitBox 设计文档（`agent_box/git-box`）

日期：2026-11-30  
仓库：`https://github.com/lianjunbin/agent_box`（本地：`/Users/lianjunbin/Documents/agent_box`）

---

## 1. 背景与目标

### 背景
本地 `~/Documents` 下同时维护多个前端业务仓库（如 `pixcake-admin-web`、`evoto-business-admin` 等），日常需要：
1. 在**主开发仓**做功能开发；
2. 在**原型副工作区（`xxx-worktrees`）**查看产品/设计原型分支（如 `prd/...`、`design/...`）；
3. 在 Cursor、VS Code、Antigravity、SourceTree、终端等不同客户端之间频繁切换。

此前部分仓库采用“在 `xxx-worktrees/` 下按分支建多个子目录”的方式，导致目录越积越多、磁盘和 `node_modules` 重复占用、客户端窗口反复重开。

### 目标
1. 在 `agent_box` 建立类似 `DamionH0108/tools` 的多工具单仓结构，根目录 `README.md` 索引各工具，首个工具放在 `git-box/`。
2. 构建一个 **macOS 双击可打开的原生 `.app`（`GitBox.app`）**，在一个界面里统一完成：
   - **项目分组、中文业务别名与主/副工作区配对展示**（例如 `pixcake-admin-web` 标注为“蛋糕老后台”，与固定单目录 `pixcake-admin-web-worktrees` 成对管理）；
   - **固定单目录原型工作区管理**：副工作区**只用于查看产品/设计原型分支**，固定单一目录路径（直接含代码和 `node_modules`），切分支不新增子目录；支持识别旧式多子目录 `xxx-worktrees/`，检查未提交改动后一键清理并改造成单一固定 worktree，也支持为无副工作区的项目一键初始化；
   - **高频 Git 操作 + 脏工作区切分支护栏**：查看分支、脏文件数、领先/落后远程状态；支持 Fetch、批量 Fetch、Pull、按中文名/仓库名/Jira 号秒搜并切换本地/远端分支、新建分支、快速 Commit & Push；切换分支遇到未提交残留改动时弹窗提供「丢弃改动并切换 / Stash 暂存后切换 / 取消」；
   - **多客户端直达 + 默认 `test` 环境预览**：一键在 Cursor / VS Code / Antigravity / SourceTree / 终端 / Finder 中打开主仓或副工作区；一键启动/停止本地预览服务，默认优先匹配 `package.json` 的 `test` 脚本（如 `vite --mode test`），自动识别运行端口并支持一键浏览器打开。

---

## 2. 非目标与安全边界

### 非目标（第一版明确不做）
- **不做**主仓 ↔ 副工作区跨仓合并、跨仓派生分支联动；
- **不做**交互式 Rebase、复杂三方冲突解决、Git 提交拓扑图（交由 SourceTree / IDE 处理）；
- **不做**跨电脑云同步或远程 GitLab/GitHub API 托管操作；
- **不做** Windows / Linux 打包。

### 安全与防误操作边界
- **禁止**一键自动合并到 `master` 或执行 `git push --force`；
- 清理/改造旧式多子目录 worktree 前，必须先逐个扫描子目录是否存在未提交改动（`git status --porcelain`），在界面明确列出风险并经用户二次确认后才执行；
- 所有配置（项目别名、分组、隐藏列表、扫描路径、自定义启动命令）保存在用户本机 `~/Library/Application Support/git-box/config.json`，不污染业务代码仓库。

---

## 3. 已确认决策与显式假设

### 已确认决策
- **副工作区定位**：`xxx-worktrees` 只做一件事——查看产品和设计的原型分支，始终保持单一固定 Git 工作区目录。
- **切分支护栏范围**：保留“本地有未提交残留改动时弹窗选择丢弃或 Stash 后切换”场景。
- **预览服务默认环境**：默认运行 `test` 环境（对应本机项目 `package.json` 中的 `"test"` 脚本）。
- **业务分组与搜索**：支持自定义分组、中文别名、按中文名或 Jira 编号搜索分支/项目、一键批量 Fetch。
- **技术路线**：选定 **方案 A（Swift `WKWebView` 原生外壳 + 本地零依赖 Node HTTP 服务 + 现代 Web UI）**。

### 显式假设
- 运行机器为 macOS 12+，已安装 `git`、`node` 与 Xcode Command Line Tools（`swiftc`），本机均已核实存在。
- 本地包管理器按仓库锁文件自动推断：`yarn.lock` → `yarn`，`pnpm-lock.yaml` → `pnpm`，否则 `npm`。
- `package.json` 中预览脚本匹配优先级：`test`（排除明显是单测的 `jest`/`vitest` 命令）→ `dev:test` → `serve:test` → `dev`，同时允许用户按项目在界面内覆盖。

---

## 4. 技术方案对比与选型

| 方案 | 架构 | 优势 | 取舍 | 结论 |
| :--- | :--- | :--- | :--- | :--- |
| **方案 A（选定）** | Swift `AppKit` + `WKWebView` 外壳 + 本机零依赖 Node HTTP 服务 + 静态 Web UI，`build-mac.sh` 打包 `.app` | 延续 `claude-network-guard` 轻量范式；体积仅数 MB、双击秒开；前端栈写复杂工作台效率高且易于自行维护；Node 调 `git` 与管理 dev server 子进程稳定 | 依赖本机已装 `node`（跑前端项目本身即需 Node） | **采用** |
| 方案 B | 纯 Swift（AppKit / SwiftUI）原生应用 | 零外部运行时依赖、体积最小 | 复杂列表过滤、日志流与子进程管理开发与后续迭代成本高 | 放弃 |
| 方案 C | Electron / Tauri | 跨平台生态成熟 | Electron 体积 150MB+ 过重；Tauri 需额外维护 Rust 工具链 | 放弃 |

---

## 5. 仓库与架构设计

### 5.1 仓库目录规划（`agent_box`）

```text
agent_box/
├── README.md                              # 工具合集总览与目录索引
├── .gitignore
├── docs/
│   └── superpowers/specs/
│       └── 2026-11-30-git-box-design.md   # 本设计文档
└── git-box/
    ├── README.md                          # 使用说明、构建与安装指南
    ├── build-mac.sh                       # 编译 Swift 外壳 + 打包 GitBox.app & zip
    ├── macos/
    │   ├── Info.plist                     # Bundle 元信息
    │   ├── AppIcon.svg                    # 应用图标源稿
    │   └── GitBoxApp.swift                # 启动 Node 服务、WKWebView 主窗口、退出清理
    ├── server/
    │   ├── index.mjs                      # 零依赖 Node HTTP API + 静态资源服务
    │   ├── configStore.mjs                # ~/Library/Application Support/git-box/config.json 读写
    │   ├── repoScanner.mjs                # 扫描 ~/Documents，识别主仓、单目录/旧多目录 worktrees
    │   ├── gitService.mjs                 # git status/branch/fetch/pull/checkout/stash/commit/push/worktree 改造
    │   ├── clientLauncher.mjs             # 探测并唤起 Cursor/VS Code/Antigravity/SourceTree/Terminal/Finder
    │   └── devServerManager.mjs           # 管理 test 环境预览子进程、端口探测与实时日志缓存
    ├── web/
    │   ├── index.html                     # 单页工作台入口
    │   ├── styles.css                     # 清晰高信息密度 macOS 风格工作台样式
    │   └── app.js                         # 状态管理、分组筛选、搜索、Git 操作弹窗、日志抽屉
    └── tests/
        ├── repoScanner.test.mjs           # 扫描、配对、旧式多目录识别单测（node --test）
        ├── gitService.test.mjs            # 临时 git 仓真跑：切分支、脏工作区护栏、worktree 改造单测
        └── devServerManager.test.mjs      # package.json test 脚本识别与端口解析单测
```

### 5.2 运行时架构

```mermaid
flowchart LR
    App["GitBox.app (Swift AppKit + WKWebView)"] -->|"1. 拉起子进程并传空闲端口"| Server["Node HTTP Server (127.0.0.1:port)"]
    App -->|"2. WebView 加载 UI"| Web["web/ (HTML + CSS + JS)"]
    Web -->|"REST API (/api/*)"| Server
    Server --> Git["系统 git CLI"]
    Server --> Launch["open -a (Cursor / VS Code / Antigravity / SourceTree / Terminal / Finder)"]
    Server --> Dev["test 环境 Dev Server 子进程 (yarn/npm/pnpm test)"]
    Server --> Cfg["~/Library/Application Support/git-box/config.json"]
```

- **生命周期管理**：
  - `GitBox.app` 启动时先寻找可用本地端口（默认尝试 `18920` 起递增），将端口和 `Resources/server/index.mjs`、`Resources/web` 路径传给本机 `node`（自动探测 `/opt/homebrew/bin/node`、`~/.n/bin/node`、`/usr/local/bin/node` 及 login shell `PATH`）；
  - 轮询 `http://127.0.0.1:<port>/api/health` 就绪后加载 `WKWebView`；
  - 关闭/退出应用时向 Node 服务发 `POST /api/shutdown` 并 `terminate()`，确保由 GitBox 启动的 dev server 子进程不会残留为孤儿进程。

---

## 6. 核心模块与交互设计

### 6.1 仓库扫描与配对规则（`repoScanner.mjs`）
扫描配置目录（默认 `~/Documents`）的一级子目录：
1. **主开发仓**：目录内存在 `.git`（目录或文件），且目录名不以 `-worktrees` 结尾。
2. **副工作区（原型仓）识别**：查找同级 `<主仓名>-worktrees` 目录，区分 3 种状态：
   - `missing`：目录不存在（界面提供「一键初始化原型工作区」）；
   - `single_worktree`（目标态，图 2）：目录根下直接存在 `.git` 文件/目录（且经 `git worktree list` 验证或为合法独立 Git 工作区）；
   - `legacy_multi`（旧态，图 1）：目录根下无 `.git`，但内部包含 1 个或多个含 `.git` 的子目录（界面标记“待改造”，提供「一键体检并改造为单工作区」）。

### 6.2 旧式多目录 Worktree 改造流程（图 1 → 图 2）
1. **体检（只读）**：遍历 `xxx-worktrees/*` 子目录，逐个检查当前分支、未提交文件数、是否属于主仓 `git worktree list`。
2. **确认弹窗**：明确展示将被清理的子目录清单（如有未提交改动，高亮警示并默认要求勾选确认）。
3. **执行改造**：
   - 对已注册的旧 worktree 执行 `git -C <mainRepo> worktree remove [--force] <subDir>` 并 `git worktree prune`；
   - 清理空的旧 `xxx-worktrees` 目录；
   - 在主仓执行 `git -C <mainRepo> worktree add --detach <xxx-worktrees> origin/master`（或首个可用默认远端分支 / `HEAD`），使 `xxx-worktrees` 立即成为固定单一工作区。
   - **安全保证**：改造绝不触碰主开发仓的任何代码和分支。

### 6.3 分支管理与脏工作区护栏（`gitService.mjs`）
- **分支列表**：合并本地分支与 `origin/*` 远端分支，按关键词（分支名、Jira 编号如 `14305`）实时过滤；原型工作区默认置顶展示 `prd/`、`design/` 等原型分支。
- **切分支护栏**：
  - 切换前检查 `git status --porcelain`；
  - 若干净：直接切换（若目标是远端分支 `origin/foo`，在副工作区支持直接创建跟踪分支或 `--detach` 检出，避免和主仓同名分支冲突）；
  - 若有未提交改动：返回 `DIRTY_WORKTREE` 及改动文件摘要，前端弹出护栏对话框提供：
    1. **暂存(Stash)后切换**：`git stash push -u -m "git-box auto-stash ..."` → 切换；
    2. **丢弃本地改动并切换**：`git reset --hard && git clean -fd` → 切换；
    3. **取消**。
- **基础 Git 操作**：Fetch、Pull（`--ff-only` 优先，失败给出明确提示）、新建分支、查看变更文件与简易 Diff、勾选/全部暂存 Commit、Push（禁止 `--force`）。

### 6.4 多客户端唤起与 `test` 环境预览（`clientLauncher.mjs` & `devServerManager.mjs`）
- **客户端自动探测**：启动时检查 `/Applications` 下已安装的客户端（Cursor、Visual Studio Code、Antigravity、SourceTree、iTerm/Terminal、Finder），只高亮可用项。
- **`test` 环境一键启动**：
  - 读取目标工作区 `package.json` 的 `scripts`；
  - 默认选择 `test`（若 `test` 内容为 `vite`/`vue-cli-service`/`nuxt`/`next`/`webpack` 等开发服务命令，而非 `jest`/`vitest` 单测）；否则依次回退 `dev:test`、`serve:test`、`dev`；
  - 允许在项目设置中手动指定脚本名；
  - 启动子进程后实时解析 stdout/stderr 中的 `http://localhost:<port>` / `http://127.0.0.1:<port>`，在卡片上显示运行状态与端口号，支持「打开浏览器」「查看日志」「停止服务」。

### 6.5 界面布局（`web/`）
- **左侧边栏**：分组导航（全部 / 未分组 / 自定义分组如 Pixcake、Evoto / 仅显示有副工作区 / 待改造），顶部全局搜索框（搜中文别名、仓库名、当前分支、Jira 号），「全部 Fetch」与「设置」入口。
- **右侧主工作区**：
  - 顶部筛选与状态汇总（仓库总数、待改造数、运行中预览服务数）；
  - **项目双栏卡片**：每张卡片展示「中文别名 + 仓库名 + 分组标签」，内部左右/上下清晰分为：
    - **主开发仓**：当前分支、领先/落后、脏文件数、快捷按钮（切分支 / Pull / Commit&Push / 打开客户端 / 启动 `test`）；
    - **原型工作区（`-worktrees`）**：状态标识（正常单工作区 / 旧多目录待改造 / 未初始化）、当前原型分支、快捷按钮（搜切原型分支 / Pull / 打开客户端 / 启动 `test` / 改造或初始化）；
  - **右侧抽屉 / 弹窗**：分支搜索切换面板、变更文件与 Commit 面板、旧 worktree 体检改造弹窗、`test` 服务实时日志面板。

---

## 7. 风险与应对

1. **双击 `.app` 时 GUI 环境变量缺少 `node` / `yarn` 路径**：
   - macOS 双击启动的 `.app` 默认 `PATH` 只有 `/usr/bin:/bin:/usr/sbin:/sbin`，不包含 `~/.n/bin` 或 `/opt/homebrew/bin`。
   - **应对**：Swift 外壳启动 Node 及 Node 执行子命令时，主动拼接 login shell 的 `PATH`（`/opt/homebrew/bin:/usr/local/bin:$HOME/.n/bin:$HOME/.nvm/...`）或通过 `/bin/zsh -lc` 读取一次环境 `PATH` 注入子进程。
2. **本地签名首次双击可能触发 Gatekeeper 提示**：
   - 沿用 `claude-network-guard` 的 `codesign --force --sign -` 本地签名，并在 `README.md` 写明若被拦截时右键“打开”的处理方式。
3. **副工作区切换分支时 `node_modules` 依赖变化**：
   - 切换分支不自动删装依赖；若启动 `test` 失败，日志抽屉直接展示完整报错，并提供快捷「执行安装依赖」按钮或一键打开终端。

---

## 8. 验收标准

1. `agent_box` 根目录具备清晰 `README.md` 与 `git-box/` 子项目结构，且可正常提交推送到 `https://github.com/lianjunbin/agent_box`。
2. 执行 `git-box/build-mac.sh` 可在无报错情况下编译产出本地签名的 `GitBox.app`，**双击直接打开**并加载工作台界面（无找不到 `node` 或端口连接失败问题）。
3. 打开后能自动扫描 `~/Documents` 下的仓库，正确配对主仓与 `-worktrees`，准确区分 `single_worktree`（图 2）与 `legacy_multi`（图 1），支持编辑中文别名、分组、隐藏及按中文/Jira 号搜索。
4. 自动化测试（`node --test`）在临时 Git 仓库中验证通过：
   - 正常切分支与远端原型分支检出；
   - 脏工作区切分支护栏（Stash 切换与丢弃切换两种分支路径）；
   - 旧式多目录 worktree 识别与改造为单工作区；
   - `package.json` 的 `test` 环境脚本识别与端口提取。
5. 一键打开本机已安装客户端（Cursor / VS Code / SourceTree / Finder / Terminal）与一键启停 `test` 预览服务并识别端口工作正常。

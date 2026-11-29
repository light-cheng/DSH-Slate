# DSH-Slate

[English](README.md) | **简体中文**

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="plugin/assets/icon-dark.png" />
    <img src="plugin/assets/icon-light.png" width="96" height="96" alt="DSH-Slate 图标" />
  </picture>
</p>

放在 DeepSeek Harness（DSH）右侧栏中的**工作区级「项目进度」交付驾驶舱插件**（**项目进度** / **Project Progress**）。

仓库：<https://github.com/light-cheng/DSH-Slate>

同一个项目往往会拆成十几个甚至几十个 DSH 会话。以前想要搞清“谁做了什么、测试到底过没过、下一步交付什么、还有哪几个问题没修”，只能逐个点开历史会话翻记录；**DSH-Slate** 在右侧栏维护一份按工作区隔离、跨会话持久化、且经过真实命令证据核验的项目进度视图——切换会话、刷新页面或重启 DSH 后状态完整保留。

## v0.2.0 新增能力

- **KV-Cache 友好的静态 Prompt + `project_progress_get`**：系统提示段 `dsh-slate:project-progress` 100% 静态化（状态变更期间零前缀缓存失效），配合按需查询工具 `project_progress_get`，仅在会话需要时读取权威 `taskId`、项目验收标准、未通过检查与开放问题。
- **完整测试输出查看器（`outputRef`）**：在任意验收记录或被动实测项中点击 **查看输出**，即可在单色可滚动日志查看器中查阅完整落盘输出，支持一键复制、`64 KiB` 截断明确提示，并通过严格工作区路径越界防护（`getCheckOutput`）拒绝穿越与跨工作区读取。
- **轻量被动实测感知与实时运行态**：零 token 捕获未主动汇报的测试、构建、检查或失败壳命令，归入 **最近实测（未归档）** 并展示真实退出码，支持一键 **关联到任务**（写入 `verifiedBy: 'evidence'` 真实证据）、**查看输出** 与 **忽略**；正在执行的任务同步展示低饱和石墨色 **运行中** 状态并在会话结束后消退。
- **侧栏行动闭环**：失败检查与待修问题均支持一键 **新建会话修复**（自动新建会话并带入真实命令、退出码与日志摘录）；支持手动 **+ 新建任务** 与编辑任务标题、**进行中 / 全部 / 已验收** 筛选切换、≥3 条已验收任务自动折叠，以及对已验收任务执行 **归档 / 取消归档** 保留历史且不打扰当前视图。
- **完整中英双语界面**：顶栏提供即时 **中 / EN** 切换，并按优先级自动识别宿主语言（`localStorage` → DSH `ctx.locale` → `<html lang>` → `navigator.language`），覆盖侧栏全部文案、标签标题与引导项。
- **Markdown 交付摘要一键导出**：顶栏 **复制摘要** 导出结构化交付清单，清晰区分「真实命令退出码 0 通过」与「人工确认」、列出未解与已解问题，不输出虚假的项目总完成度百分比，也绝不泄露本机用户目录绝对路径。
- **反向代理子路径与零轮询 SSE**：客户端请求采用相对路径 `api/dsh-slate/*`，同时兼容根路径 `/` 与反代子路径 `/dsh/`（DSH `0.2.2-rc.5` 反代部署请启动时传入 `--trusted-host <proxy-host:port>`）；SSE 建连稳定期间额外 `getState` 轮询次数为 `0`，异常断开后自动指数退避（`3s → 6s → 12s`）并在隐藏标签页暂停轮询。

## 核心基础能力

- **工作区严格隔离与跨进程并发安全（`schemaVersion: 2`）**：按规范化 `realpath` 工作区路径分库保存在 `${DSH_HOME}/storages/dsh-slate/projects/`，结合进程内串行队列、`O_EXCL` 跨进程文件锁、陈旧锁回收、原子临时文件替换写入与文件监听，多 Web / Headless 会话并发写入零丢失，且无损兼容 v1 旧版持久化文件。
- **完成不等于验收通过（`FR-05` 真实证据核对）**：`project_progress_report` 直接从宿主 `exec.agent` 读取权威 `sessionId` 与 `cwd`（不接受任何可伪造 `sessionId` 参数）。声明检查 `passed` 时核对本会话真实的命令执行记录与退出码（兼容内置 `bash`/`pwsh`/`shell` 与 `dsh-ops` `ops_bash` 及 Windows 引号/反斜杠归一化匹配，必须 `exitCode === 0` 且无中断或拒绝标记）：未实际执行自动降级为 `todo`，失败/取消/拒绝改判 `failed`，长输出受控落盘至 `outputs/<hash>/chk-<hash>.txt`（上限 `64 KiB`）。
- **0 token 工作区线索与一键「快速初始化」**：空项目零 token 读取本地 Git 状态与全宽纵向可展开的真实历史会话列表（过滤已归档、空白草稿、已删及子代理会话）；点击 **快速初始化** 通过 `typertGateway` 读取最多 1–2 个根目录概览文件，数秒内建立紧凑目标与检查基线。
- **手动调整保护、删除与一键恢复**：项目目标、验收标准、任务标题、优先级、单项预估与下一交付物均可原地编辑；手动锁定字段抗拒后续会话汇报覆盖（仍保留实时测试证据），可随时点击 **恢复会话汇报** 解锁；过期任务支持行内二次确认 **删除任务**（保留工作区级问题）。
- **跨会话跳转保护与原生石墨单色视觉**：点击任务或历史会话前校验会话实时存活与归档状态（多会话任务自动回退至其他活跃会话，失效/归档原地提示不跳回主页）并保持右侧栏展开；全量沿用 `--dsw-*` 变量（无绿、交互编辑区无蓝，红仅用于失败/严重问题，黄仅用于等待/阻塞），初始栏宽约 `420px` 且绝不覆写用户拖动宽度。

## 界面一览

打开尚未初始化的空白项目，零 token 展示本地 Git 线索、真实历史会话入口与一键快速初始化：

![空项目零 token 线索与快速初始化](plugin/assets/screenshots/03-empty-bootstrap.png)

英文浅色模式总览：展示紧凑项目目标、顶部行动计数（不展示虚假的项目总完成度百分比）、纵向任务时间轴、真实命令证据验收记录、待修问题，以及顶栏双语切换与 **Copy summary** 导出按钮：

![英文浅色单色总览](plugin/assets/screenshots/01-light-overview.png)

深色模式下 `--dsw-*` 表面层级与右侧 Tab 的 `16px` 矿石板岩深色图标自动联动切换：

![英文深色单色总览](plugin/assets/screenshots/02-dark-overview.png)

被动实测感知将未主动汇报的实测命令收入 **Recent checks (unlinked) / 最近实测（未归档）**，展示真实退出码并提供 **Link to task / 关联到任务**、**View output / 查看输出** 与 **Dismiss / 忽略**，与任务驾驶舱并排协作：

![被动实测感知与任务驾驶舱](plugin/assets/screenshots/04-edit-neutral.png)

展开失败检查项后可直接核对真实命令、退出码、点击一键 **Fix in new session / 新建会话修复**，并在下方单色可滚动查看器中浏览和复制完整输出：

![失败检查详情与完整输出查看器](plugin/assets/screenshots/05-evidence-detail.png)

中文浅色模式在 **新建会话修复** 收敛问题后的状态，展示 **进行中 / 全部 / 已验收** 筛选条、手动建卡入口以及自动折叠的已验收任务分组：

![中文浅色筛选、手动建卡与已验收自动折叠](plugin/assets/screenshots/06-navigation.png)

## 整体架构

```text
DSH 会话运行时（Web / Desktop / Headless）
  ├─ systemPrompt.section  ──► 100% 静态引导段（零 KV-Cache 前缀失效）
  ├─ project_progress_get  ──► 按需查询权威项目状态与 ID
  ├─ project_progress_report ─► 绑定真实 exec.agent sessionId + cwd，核对 shell exitCode === 0
  └─ session/event 观察器   ──► 零 token 捕获未归档测试/构建/失败命令执行
                                        │
                                        ▼
                       工作区隔离存储（src/store.js，schemaVersion: 2）
                       realpath 路径哈希 · O_EXCL 跨进程锁 · 原子写入
                       ${DSH_HOME}/storages/dsh-slate/projects/<hash>.json
                       ${DSH_HOME}/storages/dsh-slate/outputs/<hash>/<id>.txt
                                        │
                                        ├──► 认证相对路径 RPC（api/dsh-slate/rpc）
                                        └──► 零轮询认证 SSE（api/dsh-slate/events）
                                                 │
                                                 ▼
                       右侧栏交付驾驶舱（src/client.js + src/styles.css）
                       约 420px 初始栏宽 · 中/EN 双语 · 完整日志查看器 · 一键修复会话 · Markdown 导出
```

## 安装方式

### `desktop` 与 `web` Profile 安装对照表

DeepSeek Harness 为桌面端应用和浏览器端 `dsh web` 维护独立的插件 Profile，请按实际启动方式安装到对应 Profile：

| 使用方式 | 目标 Profile | 从 npm 安装 | 从本地源码链接安装（`./plugin`） |
|---|---|---|---|
| **DeepSeek Harness 桌面端应用** | `desktop` | `dsh plugin --profile desktop add @lightcheng/dsh-slate` | `dsh plugin --profile desktop add link:"$(pwd)/plugin"` |
| **独立浏览器服务（`dsh web`）** | `web` | `dsh plugin --profile web add @lightcheng/dsh-slate` | `dsh plugin --profile web add link:"$(pwd)/plugin"` |
| **两者同时使用** | `desktop` 与 `web` | 分别执行以上两条命令 | 分别执行以上两条命令 |

如果终端尚未将 `dsh` 加入 `PATH`，可直接调用随应用附带的 CLI 可执行文件：

- **macOS**：
  ```sh
  "/Applications/DeepSeek Harness.app/Contents/Resources/runtime/cli/bin/dsh" plugin --profile desktop add @lightcheng/dsh-slate
  ```
- **Windows（PowerShell / cmd）**（若已将内置 CLI 加入 `PATH` 也可直接执行 `dsh`）：
  ```cmd
  "%LOCALAPPDATA%\Programs\DeepSeek Harness\resources\runtime\cli\bin\dsh.cmd" plugin --profile desktop add @lightcheng/dsh-slate
  ```

从本地源码构建并链接安装：

```sh
git clone https://github.com/light-cheng/DSH-Slate.git
cd DSH-Slate
cd plugin && npm run build && cd ..
dsh plugin --profile desktop add link:"$(pwd)/plugin"
```

若通过反向代理子路径（如 `/dsh/`）暴露 `dsh web`，请在 DSH `0.2.2-rc.5` 启动参数中传入 `--trusted-host <proxy-host:port>`，以确保 `api/dsh-slate/*` 的认证 RPC 与 SSE 正常通过宿主 Host 校验。

### 30 秒自检：装完看不到「项目进度」标签页怎么办？

1. **核对安装目标 Profile（`desktop` vs `web`）**：使用桌面端应用必须安装到 `--profile desktop`；使用命令行 `dsh web` 则必须安装到 `--profile web`。
2. **确认插件已写入对应 Profile 的 `package.json`**：检查 `~/.dsh/profiles/<desktop|web>/package.json`（Windows：`%USERPROFILE%\.dsh\profiles\<desktop|web>\package.json`），确认 `dependencies` 中包含 `@lightcheng/dsh-slate`。
3. **重启宿主并刷新页面**：若安装输出 `restart-required`，请彻底退出并重新打开 DeepSeek Harness 桌面端（或重启 `dsh web`），并在浏览器刷新当前标签页。
4. **核对 DSH 版本与工作区上下文**：执行 `dsh --version` 确认宿主版本 `>= 0.2.2-rc.5`（兼容 `0.2.x`），进入任意工作区会话后展开右侧栏即可看到 **项目进度** / **Project Progress** 标签页。

> 正式可发布插件代码与产物位于 [`plugin/`](plugin/) 目录；`prototype-plugin/` 仅作早期原型档案保留，不参与加载与发布。

## 安全与边界

- **严格认证通信**：侧栏所有写操作与 SSE 推送通过 `ctx.connection.fetch` 挂载在 DSH `/api` 入口之后，复用宿主 `BrowserAuth`、Host/Origin 校验与 `owner` Peer 鉴权（未认证请求返回 HTTP `401`）。
- **权威上下文与路径隔离**：`project_progress_get` 与 `project_progress_report` 均不接受可伪造的 `sessionId` 或 `workspacePath` 入参；`getCheckOutput` 严格校验规范路径必须落在当前工作区专属 `outputs/<hash>/` 目录内，拒绝任何目录穿越或跨工作区读取。
- **零外部外呼**：不收集遥测、不加载远程字体或 CDN 资源，也绝不在后台发起未授权模型请求。

## 开发与验证

```sh
cd plugin
npm run verify      # 编译 lib/client.js，校验 185 项双语键/图标/单色规则，并运行 6 组共 49 项单元与并发测试
npm pack --dry-run  # 预演检查最终 npm 发布包内容
```

隔离真实 DSH 端到端回归（新建临时 `DSH_HOME`、Profile 与测试项目，全程零修改现有 `~/.dsh/profiles/{desktop,web}`）：

```sh
node plugin/scripts/e2e-v02.mjs       # 完整 v0.2.0 AC-01..AC-15 验收（含 /dsh/ 反代子路径与 SSE 校验）
node plugin/scripts/e2e-dsh.mjs       # v0.1 基线 AC-01..AC-08 端到端验收
node plugin/scripts/e2e-autoflow.mjs  # 主动汇报与一键快速初始化验收
```

更多细节请参阅 [SPEC.md](SPEC.md)、[TESTING.md](TESTING.md)、[RELEASE.md](RELEASE.md) 与 [MARKETPLACE.md](MARKETPLACE.md)。

## 开源许可

[MIT](LICENSE)

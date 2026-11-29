# Release notes

English is the default; the Chinese version follows below.

## English

### Publishing

Creating a GitHub release publishes `plugin/` (`@lightcheng/dsh-slate`) to npm automatically (`.github/workflows/release.yml`, npm trusted publishing via OIDC, no npm token or secret). Tag the release `vX.Y.Z`, matching `plugin/package.json`'s `version`; a mismatch fails the workflow before anything is published. A release marked **pre-release** is published to the `next` dist-tag; a stable release goes to `latest`.

### v0.2.0 — Workspace Delivery Cockpit *(locally committed; awaiting user acceptance prior to remote push, GitHub Release, and npm publish)*

- **KV-Cache friendly static prompt + `project_progress_get` (`FR-10`)**: replaced dynamic workspace state injection inside `systemPrompt.section` with a 100% static prompt guidance block (zero KV-cache prefix invalidation across revisions) paired with an on-demand `project_progress_get` tool returning authoritative `taskId`s, acceptance criteria, failing/todo checks, and open issues; `project_progress_report` now also echoes remaining failed checks and open issues in its rendered response. Tool parameters and output schemas enforce single-type JSON Schema compatible with DSH `0.2.2-rc.5` `assertSupportedJsonSchema`.
- **Full test output viewer (`FR-11`)**: added `getCheckOutput` RPC with canonical path containment inside the active workspace's `outputs/<hash>/` directory (rejecting path traversal and cross-workspace probes) and a monochrome scrollable log viewer in the sidebar with one-click copy and explicit `64 KiB` truncation indicators.
- **Reverse-proxy subpath & zero-poll SSE (`FR-12`)**: switched client transport to relative `api/dsh-slate/*` URLs compatible with both `/` and `/dsh/` reverse-proxy subpaths; steady SSE connections issue `0` extra `getState` polls, degrading with exponential backoff (`3s → 6s → 12s`) and hidden-tab pause when disconnected; server-side `watchWorkspace` reduces fallback polling to `5000ms` when `fs.watch` is healthy.
- **Passive real execution observation & live running state (`FR-13`)**: added zero-token `session/event` (`{ global: true }`) passive observation of unlinked test/build/lint/failed shell commands into `observedExecutions` (sliding cap of 10 with automatic orphan output cleanup), surfaced under **Recent checks (unlinked)** with **Link to task** (`verifiedBy: 'evidence'`), **View output**, and **Dismiss**, alongside live graphite **Running** indicators on active tasks.
- **Sidebar action cockpit (`FR-14`)**: added one-click **Fix in new session** (`triggerFixSession`) on failed checks and open issues, manual **+ New task** creation and inline task title editing (`createTask`, `updateTask`), **Active / All / Verified** filter tabs, auto-collapse for 3 or more verified tasks, and **Archive / Unarchive** (`archiveTask`) preserving history.
- **Full English / Chinese bilingual UI (`FR-15`)**: built a 200-key verified `en`/`zh` i18n layer (including structured `activityEntries` with lossless legacy v1 activity translation) with instant header **中 / EN** switching and automatic locale detection (`localStorage` → DSH `ctx.locale` → `<html lang>` → `navigator.language`).
- **Hardened FR-05 evidence verification**: requires an explicit `command` to certify `state: 'passed'` and uses a quote-aware shell analyzer tracking `#` comments, `set -e`/`set +e`, `pipefail`, subshells `(...)`, brace groups `{ ...; }`, nested `bash -c`/`pwsh -Command`, pipes, and non-executing flags (`--help`, `--dry-run`, `--collect-only`, `--no-run`) so masked or non-test commands cannot forge evidence passes.
- **Markdown delivery summary export (`FR-16`)**: added one-click **Copy summary** (`formatDeliveryMarkdown`) cleanly separating exit-0 verified evidence from manual confirmation and listing open/resolved issues, with zero overall project completion percentage and zero local home-directory path leakage.
- **Schema v2 & issue title cleanup**: introduced lossless `schemaVersion: 1 → 2` state normalization/upgrade and `sanitizeIssueTitle` to strip redundant `[P0]`–`[P2]` severity prefixes without altering titles such as `P2P ...`.
- **Documentation & installation guide (`FR-17`)**: refreshed v0.2.0 screenshots and bilingual documentation with a `desktop` vs `web` Profile installation comparison table, macOS/Windows `dsh` executable path examples, reverse-proxy `--trusted-host` notes, and a 30-second troubleshooting self-check.

### v0.1.2 — `ops_bash` Evidence Verification & Windows Command Matching

- **Support `dsh-ops` shell tools in FR-05 verifier**: `extractShellExecutions` now inspects `ops_bash` (`ops_pwsh`, `ops_shell`, `powershell`, `cmd`) in addition to built-in `bash`/`pwsh`/`shell`, including `script_path` invocations and `workdir` metadata.
- **Strict `dsh-ops` failure & background detection**: `parseShellOutputStatus` recognizes `[cancelled]`, `[signal: ...]`, `[error: ...]`, structured `[CODE; effects: ...; retry: ...]` markers, `[POLICY_DENIED: ...]` / sandbox refusal markers, and `dsh-ops` promoted background jobs (`[still running after ...ms; moved to background job ...]`) so aborted/denied/running commands are never counted as passed.
- **Windows path/quote command matching**: `findMatchingExecution` adds normalized slash/quote fallback matching (`\` / `\\` / `/` and `"` / `'`) so Windows commands like `icacls "C:\..."` match reported checks reliably.

### v0.1.1 — Missing-Session Guard, Task Deletion & Windows Fixes

- **Missing / archived session navigation guard**: clicking task titles, `最近通过`, check/issue source buttons, or bootstrap session chips validates session availability against live `useSessions` and `archivedSessionIds`. Multi-session tasks automatically fall back to another surviving live session; deleted or archived sessions stay on the current view without kicking DSH back to the Home screen, showing an inline notice plus `会话已删除` / `会话已归档` cues.
- **Inline two-step task deletion**: added `deleteTask` RPC (`删除任务` → `确认删除` / `取消`) so obsolete or orphaned quick-init tasks can be removed cleanly, clearing task-bound checks while detaching linked issues to workspace level.
- **Windows path & workspace matching**: fixed `workspaceDisplayName` and path normalization to handle `\` separators and Windows drive-letter casing in both client headers and Quick Init workspace matching (`collectWorkspaceSessions`).
- **Polling & store queue resilience**: transient `Failed to fetch` notices automatically clear once `getState` polling recovers, and `store.mutate` queue cleanup now handles updater rejections cleanly without emitting Node `unhandledRejection`.

### v0.1.0 — Initial Release Candidate

- **Workspace-isolated project store**: stores each canonical (`realpath`) workspace under `${DSH_HOME}/storages/dsh-slate/projects/` using an in-process serial queue, `O_EXCL` cross-process lock files, stale-lock eviction, atomic writes, and workspace file watchers. Concurrent Web and Headless sessions write safely without overwriting each other.
- **Authoritative identity & evidence verification (`project_progress_report`)**: resolves `sessionId` and `workspacePath` directly from DSH's `exec.agent` context (no spoofable `sessionId` input parameter) and cross-checks reported `passed` checks against actual `tool/call` and `tool/result` shell executions (`exitCode === 0`). Cross-session executed checks automatically clear stale unexecuted `todo` placeholders and resolved `failed` checks on the same `taskId`; same-session TDD red-to-green renames reuse the active unverified task automatically; user-verified tasks clear stale top priority alerts while preserving honest historical check records.
- **Automatic reporting & compact guidance (`systemPrompt.section`)**: conditionally injects `dsh-slate:project-progress` when `systemPrompt` and the reporting tool are available in a session.
- **Zero-token bootstrap hints & bounded Quick Init**: empty projects surface read-only Git facts (`branch`, `latestTag`, uncommitted count, latest commit) and an expandable full-width vertical list of real sidebar sessions (excluding archived, blank, deleted, and subagent sessions) without spending model tokens, plus a bounded **Quick Init** button via `typertGateway`.
- **Manual overrides & cross-session navigation**: manual edits on project goal, acceptance criteria, task priority, per-task estimate, and next deliverable survive subsequent session reports until restored. Clicking historical sessions, tasks, or verified items opens the target `sessionId` while keeping the right sidebar tab active.
- **Native monochrome DSH UI, dual-theme icons & localized Plugin Manager entry**: built around `--dsw-*` semantic tokens with `16px` goal typography, initial ~`420px` width without clobbering user drags, `16px` mineral slate light/dark tab icons, and concise en/zh plugin detail pages.

---

## 中文

### 发布方式

发布 GitHub Release 会通过 `.github/workflows/release.yml` 自动把 [plugin/](plugin/)（包名 `@lightcheng/dsh-slate`）发布到 npm（采用 npm OIDC Trusted Publishing，无需长期 `NPM_TOKEN`）。Release tag 需为 `vX.Y.Z`，且与 `plugin/package.json` 的 `version` 一致；勾选 **pre-release** 会发布到 `next` 标签，正式 Release 发布到 `latest`。

### v0.2.0 — 工作区交付驾驶舱 *（已仅做本地提交；待用户亲自验收后再决定远端推送、GitHub Release 与 npm 发布）*

- **KV-Cache 友好的静态 Prompt + `project_progress_get`（`FR-10`）**：将 `systemPrompt.section` 改造为 100% 静态引导段（状态更新期间零前缀缓存失效），新增按需查询工具 `project_progress_get` 返回权威 `taskId`、项目验收标准、未通过/待检记录与开放问题；`project_progress_report` 返回文本同步附带剩余未通过检查与开放问题索引。全部工具 Schema 遵循 DSH `0.2.2-rc.5` `assertSupportedJsonSchema` 单一类型约束。
- **完整测试输出查看器（`FR-11`）**：新增 `getCheckOutput` RPC（严格限制于当前工作区专属 `outputs/<hash>/` 目录，拒绝路径穿越与跨工作区探测），并在侧栏提供单色可滚动日志查看器、一键复制与 `64 KiB` 截断提示。
- **反向代理子路径与零轮询 SSE（`FR-12`）**：客户端切换为相对路径 `api/dsh-slate/*`，同时兼容 `/` 与 `/dsh/` 反代子路径；SSE 稳定建连期间额外 `getState` 轮询为 `0` 次，断线时自动指数退避（`3s → 6s → 12s`）并在隐藏标签页暂停；服务端 `watchWorkspace` 在 `fs.watch` 正常时将兜底轮询降至 `5000ms`。
- **轻量被动实测感知与实时运行态（`FR-13`）**：新增 `session/event`（`{ global: true }`）零 token 被动观察器，自动捕获未主动汇报的测试/构建/检查/失败命令进入 `observedExecutions`（上限 10 条并自动清理淘汰输出文件），在侧栏 **最近实测（未归档）** 支持一键 **关联到任务**（`verifiedBy: 'evidence'`）、**查看输出** 与 **忽略**，同时在活跃任务上展示石墨色 **运行中** 指示。
- **侧栏行动闭环（`FR-14`）**：失败检查与待修问题均支持一键 **新建会话修复**（`triggerFixSession`）；支持手动 **+ 新建任务** 与行内标题编辑（`createTask` / `updateTask`）、**进行中 / 全部 / 已验收** 筛选、≥3 条已验收任务自动折叠，以及 **归档 / 取消归档**（`archiveTask`）保留历史。
- **完整中英双语界面（`FR-15`）**：内置 200 键严格对齐的 `en`/`zh` 双语词典（含结构化 `activityEntries` 及 v1 历史中文动态自动英文化），提供顶栏 **中 / EN** 即时切换与宿主语言自动识别（`localStorage` → DSH `ctx.locale` → `<html lang>` → `navigator.language`）。
- **FR-05 证据防伪加固**：`state: 'passed'` 强制要求提供实际执行命令，并引入引号感知 Shell 词法分析器，完整识别 `#` 注释、`set -e`/`set +e`、`pipefail`、`(...)` / `{ ...; }` 分组、嵌套 `bash -c` / `pwsh -Command`、无 `pipefail` 管道及 `--help` / `--dry-run` / `--collect-only` / `--no-run` 等非执行参数，防止未执行或失败被掩盖的命令误标为通过。
- **Markdown 交付摘要导出（`FR-16`）**：顶栏新增一键 **复制摘要**（`formatDeliveryMarkdown`），准确区分真实退出码 0 证据通过与人工确认、列出未解与已解问题，不含项目总完成度百分比，不泄露本机用户目录绝对路径。
- **Schema v2 与问题标题去重**：新增 `schemaVersion: 1 → 2` 无损读取升级，并随本版合入 `sanitizeIssueTitle` 清洗问题标题重复携带的 `[P0]`–`[P2]` 前缀（不误伤 `P2P ...`）。
- **文档与安装排查升级（`FR-17`）**：刷新 v0.2.0 实测截图，补充 `desktop` vs `web` Profile 安装对照表、macOS/Windows `dsh` 可执行路径示例、反代 `--trusted-host` 说明与 30 秒安装自检指南。

### v0.1.2 — 兼容 `ops_bash` 证据核验与 Windows 命令匹配

- **自动证据核验支持 `dsh-ops` 工具链**：`extractShellExecutions` 在原有内置 `bash`/`pwsh`/`shell` 基础上纳入 `ops_bash`（及 `ops_pwsh`/`ops_shell`/`powershell`/`cmd`），并支持读取 `script_path` 与 `workdir`。
- **补全 `dsh-ops` 失败与后台标记识别**：`parseShellOutputStatus` 识别 `[cancelled]`、`[signal: ...]`、`[error: ...]`、结构化 `[CODE; effects: ...; retry: ...]`、`[POLICY_DENIED: ...]` / 沙箱拒绝标记及后台升级标记（`[still running after ...ms; moved to background job ...]`），确保中断、报错或策略拒绝绝不会被误判为通过。
- **Windows 引号与路径斜杠兼容匹配**：`findMatchingExecution` 增加引号/斜杠归一化兜底匹配，解决类似带双引号或反斜杠的 Windows 命令（如 `icacls`）因汇报口径差异导致的漏配问题。

### v0.1.1 — 失效会话跳转保护、任务删除与 Windows 兼容修复

- **失效 / 已归档会话跳转保护**：任务标题、「最近通过」、验收记录/待修问题来源按钮与空态历史会话跳转前均先核对实时会话状态；多会话任务主会话缺失时自动回退至同任务其他活跃会话；目标已删除或归档时阻止误跳回「探索未至之境」空主界面并原地展示引导提示，同时标注 `会话已删除` / `会话已归档`。
- **行内二次确认删除任务**：新增 `deleteTask` 领域与 RPC 接口，并在任务操作区提供 `删除任务` → `确认删除` / `取消`，清理旧初始化或已删会话残留的任务卡及其绑定检查项，保留关联问题为工作区级跟进项。
- **Windows 路径与盘符大小写兼容**：修复侧栏顶栏按 `/` 和 `\` 提取项目名称，修复 `collectWorkspaceSessions` 与客户端工作区快照对 Windows 盘符大小写不一致导致的匹配遗漏。
- **轮询恢复与存储队列异常处理**：后台 `getState` 轮询恢复后自动清除瞬时 `Failed to fetch` 提示，同时修复 `store.mutate` 拒绝路径中 `Promise.prototype.finally` 产生的未捕获拒绝隐患。

### v0.1.0 — 首个公开发布候选版

- **工作区隔离与跨进程安全存储**：按 `realpath` 规范化工作区路径隔离落盘至 `${DSH_HOME}/storages/dsh-slate/projects/`，结合进程内串行队列、`O_EXCL` 跨进程文件锁、陈旧锁回收与原子替换写入，多 Web / Headless 会话并发写入不丢更新。
- **权威身份与真实命令证据核对（`project_progress_report`）**：直接从 `exec.agent` 读取真实 `sessionId` 与工作区路径，不提供可伪造入参；声称 `passed` 必须匹配本会话真实的 `tool/call` 与 `tool/result` 执行记录（`exitCode === 0`），否则降级为 `todo` 或覆写为 `failed`。同一任务下后续实测通过后，自动清理早期遗留的 `todo` 占位与已解决的旧 `failed` 检查；同会话 TDD 由红转绿改名自动复用未验收任务；人工确认「验收通过」后清除顶部优先告警并诚实保留历史检查记录。
- **日常会话主动汇报（`systemPrompt.section`）**：条件注入 `dsh-slate:project-progress` 引导段。
- **0 token 工作区线索与可控「快速初始化」**：空项目零消耗读取本地 Git 状态与全宽纵向可展开的真实历史会话列表（过滤已归档、空白草稿、失效与子代理会话），支持一键触发受控初始化新会话。
- **手动覆盖保护与跨会话保持**：手动修改项目目标、验收标准或任务预估/优先级/交付物后不被会话报告静默覆写，随时支持「恢复会话汇报」；点击历史会话或任务直接跳转来源真实会话并保持右侧栏打开。
- **DSH 原生石墨单色界面、双主题图标与双语插件详情**：全量跟随 `--dsw-*` 变量、收敛 `16px` 目标标题、保留约 `420px` 初始宽度且不覆写用户拖动宽度，随深/浅色模式自动切换 `16px` 矿石板岩 Tab 图标，并在插件页提供精简中英说明。

# 测试基线与隔离验收报告

> **证据区分**：本文件区分三类证据：**本轮 0.2.0 重构（M5，2026-11-29 新执行，`v020-*`）**、**被重构取代的旧版本地 0.2.0 草案（工具汇报模型，`v02-*`，仅作历史）**、**已发布版本 `v0.1.0`–`v0.1.2` 与早期原型的基线**。不以旧结果冒充本轮验收。

## 隔离测试环境规范（本轮）

- **宿主**：`/Applications/DeepSeek Harness.app/Contents/Resources/runtime/cli/bin/dsh`（`0.2.2-rc.5`）。
- **独立环境**：实机脚本在 `.test-runtime/<label>-<id>/` 下新建临时 `DSH_HOME` 和 `HOME`（`HOME` 影响宿主进程的 `os.homedir()` 与 Mem0 OSS 路径；**DSH 的默认工作区不受影响，仍是真实的 `~/Documents/deepseek-harness/default-workspace`，所以测试不在默认工作区执行任何命令**），从 `web` / `headless` 模板新建 Profile；Slate 一律用 `npm pack` 的 **tarball** 安装（加 `@deepseek-ai/schemastery`），不用 `link:`。
- **网络与模型**：`127.0.0.1` 随机端口、`--no-open`。模型固定 **`workbuddy/deepseek-v4.1-flash`**，经本机 Magpie 网关（`127.0.0.1:3425`）；脚本在网关前放一个记录代理（只记哈希、计数、TTFB、usage，不存正文），本机网关接受任意 bearer，**未读取、未保存任何凭据**。
- **测试辅助插件**：`plugin/scripts/e2e-helper/`（不随包发布），只装进临时 Profile，提供鉴权路由转发 `typertGateway`（建工作区、建会话、投递、取消、归档）和 `strata/fold-landed` 记录；不注册工具、提示词或界面。AC-01 的有/无 Slate 两个 Profile 都装了它。
- **零污染**：每个脚本开始与结束都对 `~/.dsh/profiles/{desktop,web}/package.json` 取 SHA-256；本轮全部一致（desktop `994aa3d0…`，web `57ab3190…`）。结束后停服务、删除临时目录。

## 本轮 0.2.0 重构验收（M5，分支 `claude/slate-020-m5-5f3479`）

### 1. 构建、门禁、单测、UI 压测、打包

| 命令 | 结果 |
|---|---|
| `npm run build` | `lib/client.js` 约 166 KB |
| `npm run verify` | 中英 196 键一致；静态门禁 X1/X2/X3/X4（词典）/X5/X6/X7/X8 与 M4 的 X10/X11 静态部分、图标、单条 EventSource 全过；15 个套件 **129/129** |
| `npm run test:ui-stress` | **40 项全过，浏览器错误 0**（真实 DSH web，360/420/600 px × 中/英 × 浅/深，X4–X7、X12–X15、AC-11–AC-15 的 Client 侧，悬停冻结 5 次推送 DOM 不变、离开 160 ms 内应用） |
| `node scripts/dock-ui-test.mjs` | **15 项全过**（AC-17、AC-18、X10/X11 运行时、热生效 61 ms、三兄弟并排不换行；临时 DSH，`~/.dsh` 不变） |
| `npm pack --dry-run` | `lightcheng-dsh-slate-0.2.0.tgz`，56 个文件，不含 `scripts/`、`test/`、`.test-runtime/`、已删除的旧文件；版本仍为 `0.2.0` |

### 2. 隔离实机验收 `node plugin/scripts/e2e-020.mjs`（SPEC §6.3.3）

报告：[v020-e2e-report.json](test-results/v020-e2e-report.json)（2026-11-29 完整一轮，AC-15 取其后的定向重跑，AC-08 取解析修复后的确认重跑）。截图：`previews/v020-*.png`。

| AC | 结果 | 实测 |
|---|---|---|
| AC-01 0 Token | **PASS** | 装与不装 Slate：系统提示词 SHA-256 相同（`2f43f103…`，5965 B）、tools 相同（31 个，`7d72e7f8…`）、runtime context 段数相同（3）；Projects Tab 打开、周期 10 s 空闲 **600 s：模型请求 0 次**，期间对账 60 次 |
| AC-02 实时状态 | **PASS** | 真实 web 会话：`running → approval → running → failing`，每次变化到达浏览器 ≤ 254 ms（审批行 `touch ../outside-approved.txt`，结束行 `exit 1 · npm test`） |
| AC-03 跨进程与冷会话 | **FAIL（SPEC 冲突）** | Headless 完成后 5.9 s 显示 `done`（周期 10 s）✔；强杀运行中的 Headless 后 **127 s** 才显示 `interrupted`。这正是 §2.7.2「冷读尾部 `turn/start` 无 `turn/end` 且最后事件早于 2 分钟」的规则；AC-03 要求「下一周期」。`session/list.running` 对其他进程的会话恒为 `false`，`session.lock` 为空文件（系统级锁），没有不依赖平台的存活信号。需主控在「改 AC-03 措辞」与「加锁探测」之间定 |
| AC-04 节律与暂停 | **PASS** | 可见时 24 s 内对账 2 次；页面隐藏 60 s：定时对账 **0** 次，实时会话照常进入快照；恢复可见后 **97 ms** 对账；设置页改「手动」**8 ms** 生效，25 s 内对账 0 次 |
| AC-06 过滤 | **PASS** | `[dsh-mem0:delegated review]`、空白草稿、已归档、真实 subagent 会话（1 个）都不出现，父会话正常；runtime-context 不改状态由 `state-machine.test` 覆盖 |
| AC-08 防误报 | **PASS** | `llm/retry` 注入 3 次 503 后成功 → `done`、从未 `error`；用户中止 → `idle`；`npm test \|\| true` → 不 `failing`；`ls does-not-exist` → 无证据；先失败后修好再通过 → `done`。一次重跑暴露并修复了退出码解析缺陷（见下文「本轮修复」）。修复后的确认重跑中模型用 `npm test 2>&1; echo "[exit code: $?]"`，被正确视为掩盖、两次都不记证据，会话为 `done`；有记录的「先失败后通过」由 `state-machine.test` 覆盖 |
| AC-10 0.1.2 升级 | **PASS** | 用 npm 上的 `@lightcheng/dsh-slate@0.1.2` tarball 与其 `store.js`/`domain.js` 生成 v1 状态（手填目标 + 1 个任务），原地装 0.2.0：目标与 2 条验收标准迁入 v3（`source: legacy`）；v1 文件 SHA-256 不变；设置页「旧版记录」列出并「复制为 Markdown」（382 字符，无绝对路径）；合成的本地 v2 文件可读 |
| AC-14 导航 | **PASS** | 会话行（跨工作区）、需介入行、Dock 悬停卡条目都打开目标会话，侧栏保持在「项目」Tab；已归档会话就地提示「This session is archived and cannot be opened」，不跳转 |
| AC-15 派发与修复 | **PASS** | 「新建会话修复」真实建会话并跳转，Tab 保持；提示词含失败命令、退出码与摘要，测试输出里的 `token=ghp_…` 变为 `[REDACTED]`，不含 `project_progress`；向空闲会话派发后它进入 `running` |
| AC-16 输出查看 | **PARTIAL** | 内存命中与冷日志（重启服务后按 callId 读）都显示完整输出并可复制（998 字符），密钥已遮盖；伪造 id 与跨会话 id 都返回 `slate/evidence-not-found`。**> 64 KiB 截断无法实机触发**：DSH 0.2.2-rc.5 的 bash 工具把单次结果限制在约 49 KB（80 KB 输出得到 49 953 B），截断逻辑由 `test/rpc.test.mjs` 覆盖 |
| AC-19 通信 | **PARTIAL** | 未认证 RPC / SSE 均 401；一个窗口 1 条 EventSource（Tab 与 Dock 共用）；SSE 稳定 10 s 额外轮询 0 次；`/dsh/` 反代子路径（`--trusted-host`）下 Tab 打开、Slate 请求 404 为 0、SSE 与 RPC 均 200。**Desktop `dsh-app://` 未覆盖**：需要桌面应用，而本轮禁止改动 `~/.dsh` |

浏览器侧 Slate 相关 console 错误 0，Host 输出无 Slate 报错。

### 3. 三件套联合测试 `node plugin/scripts/trio-020.mjs`（SPEC §6.3.4，Phase 1）

报告：[v020-trio-report.json](test-results/v020-trio-report.json)。安装：Slate tarball、`@lightcheng/dsh-strata@0.5.1`（`../DSH-Strata` @ `741acd4` 打包）、`dsh-mem0@0.4.1`（`../DSH-Mem0` @ `6b9d5bf` 打包）；两个兄弟仓库只读，未改动。Mem0 用 `scripts/mock-mem0-server.mjs`（`backend: server`，`translateMemories`/`hygieneEnabled` 关），T3/T4 改用临时 HOME 下的一次性 OSS 存储（本地确定性 embedding 替身）；测试 user id `dsh-slate-trio-test-user`，未读写真实记忆。模型窗口设为 40K、Strata 压缩余量 1024，以便实测 65% / 75%。

| T | 结果 | 实测 |
|---|---|---|
| T1 水位 | **PARTIAL** | 65% 档符合：另一会话行显示 `67%`（warning 色），当前会话自己那一行不显示。Slate 在轮次结束时采样到 81%，但 Strata 随即清理了上下文（「cleared outdated runtime context, freeing ~5.2K」）；读取时 Slate 显示 `68%`、Strata 卡片为 `67.8%`（差 ≤ 1 个百分点）。≥ 75% 的 error 数字只持续到下一次对账。Strata 的轮次结束整理晚于 Slate 的 `turn/end` 采样，需主控确认这是否符合 T1 的本意 |
| T2 阶段 | **PASS** | Strata 自动摘要折叠落地（tier 1，「automatic digest (3 messages)」），该会话详情出现 3 条折叠主题；在 Slate 存储、快照与详情中 grep 不到 summary 原文（5 段比对） |
| T3 worktree | **PASS** | 带 origin 的仓库与其 worktree 各一个会话：Slate 只有一个项目 `trio-shared`；两个会话的 Mem0 chip 均为「project trio-shared」，逐字相等 |
| T4 主目录与默认工作区 | **PASS** | 主目录会话与默认工作区会话都归入「未归属项目」；Mem0 chip 均为「global」。需要把临时 HOME 放在任何 git 仓库之外且路径不含软链（`LIVE_RUN_ROOT=/private/tmp/...`），原因见下 |
| T5 server 后端 | **PASS** | `mem0Context` 为 false；无项目背景、无「存入记忆」、无 `—`/`0%`/未安装占位；console 错误 0 |
| T8 三个 Dock | **PASS** | 右侧栏打开、composer 560 px：Mem0 → Strata → Slate 同一行、不重叠；Slate 短句「待命」宽 22 px（12 个汉字 132 px） |
| T9 前缀缓存 | **PARTIAL** | 相同的全新 Mem0 状态下，只装 Mem0+Strata 与三者都装时系统提示词字节相同。本机网关不返回缓存命中字段，命中率 0 对 0，无法比较。（第一次跑时提示词不同，差异行全部来自 Mem0 召回的记忆，Slate 没有新增任何一行） |
| T10 并发 TTFT | **FAIL** | 3 会话并发、Slate 周期 10 s：上游 TTFT 中位数 1065 → 1136 ms（+6.7%，n=9/9；另一轮 +8.1%），单次样本在 662–1699 ms 之间，网络噪声远大于 2%。Slate 可能影响的宿主侧「投递 → 首个模型请求」中位数 48 → 42 ms（另一轮 45 → 43 ms）。建议主控把 T10 改为宿主侧指标 |

**测试环境发现**：DSH 的默认工作区固定在真实 `~/Documents/deepseek-harness/default-workspace`，不随 `HOME` 变；而宿主进程的 `os.homedir()`（Slate 与 Mem0 的主目录规则都用它）跟随 `HOME`。实机测试从不让模型在默认工作区里执行命令；本轮唯一一次误写（探索阶段的 `touch approved.txt`）已当场删除，该目录现为空。另：会话 cwd 经 `realpath`，`os.homedir()` 不经，主目录路径含软链时「主目录」规则会失效（Slate 与 Mem0 的 vendor 规则相同），列为后续项。

### 4. 本轮修复（联调与验收中发现）

- 侧栏 `setGoal`/`clearGoal` 发 `revision`（原发 `expectedRevision`，Host 读不到，AC-09 冲突无法产生）；`refresh` 带 `clientId`（3 秒限流按窗口）。
- 窗口隐藏 / 显示时上报 `presence`；SSE 持有的窗口不再在 150 s 后过期（原先只有 SSE 的窗口会悄悄停掉定时对账）。AC-04 实机通过即验证了这两点。
- 新端点 `resolveProject({ sessionId })`：侧栏挂在空白草稿上时也能得到「当前项目」（草稿按 §2.5.3 不进快照），该项目以 0 会话留在快照里。**§5.2 的新增项，待主控确认写入 SPEC。**
- `getSessionDetail.changes` 读 M2 的 `{ total, deleted, top }`；无标题会话显示「会话 <短 ID>」；Dock 浮窗给未归属项目命名。
- 证据解析取**最后一个** `[exit code: N]`（宿主追加的那个）：模型自己 `echo "[exit code: $?]"` 时，原实现失败算 failed、修好后却被当成掩盖忽略，会话停在 `failing`。

## 被重构取代的旧版本地 0.2.0 草案（历史，仅作对照）

工具汇报模型（`project_progress_report` / `project_progress_get`）时期的 `e2e-v02.mjs` 结果与截图仍在 [v02-e2e-report.json](test-results/v02-e2e-report.json)、`previews/v02-*.png`。该实现与脚本已在 M1 删除，结果不代表当前 0.2.0。

## 历史正式版本验收基线（`v0.1.0`–`v0.1.2` · 已发布基线）

### 1. `v0.1.0` 初始正式版单测与隔离验收（`e2e-dsh.mjs` & `e2e-autoflow.mjs`）

- 单测与并发（`v0.1.0` 发布时 `14/14` 通过，构建 `lib/client.js` `63488` bytes）。
- 全量 `AC-01`–`AC-08` 端到端报告：[v1-e2e-report.json](test-results/v1-e2e-report.json)、独立重跑：[v1-orders-pickup-independent.txt](test-results/v1-orders-pickup-independent.txt)、[v1-mobile-independent.txt](test-results/v1-mobile-independent.txt)、[v1-manual-preservation.txt](test-results/v1-manual-preservation.txt)，截图：[v1-01-empty.png](previews/v1-01-empty.png) 至 [v1-06-evidence-detail.png](previews/v1-06-evidence-detail.png)。
- 主动汇报与空态快速初始化报告：[v2-autoflow-report.json](test-results/v2-autoflow-report.json)、[v2-autoflow-independent.txt](test-results/v2-autoflow-independent.txt)，截图：[v2-01-empty-hints.png](previews/v2-01-empty-hints.png)、[v2-02-after-quick-init-light.png](previews/v2-02-after-quick-init-light.png)、[v2-03-after-quick-init-dark.png](previews/v2-03-after-quick-init-dark.png)。

### 2. `v0.1.1` / `v0.1.2` 及 `85bd948` 增量回归基线

- 单测与三平台 CI（`macos-latest` / `ubuntu-latest` / `windows-latest`）：`18/18` 通过，覆盖失效会话跳转守卫、`deleteTask`、`ops_bash` / `dsh-ops` 证据核对、Windows 路径与 `icacls` 匹配及 `sanitizeIssueTitle` 前缀清洗。
- 隔离失效会话跳转与任务删除实测截图：[v3-missing-session-delete.png](previews/v3-missing-session-delete.png)。
- Windows DSH 实机验证（`@lightcheng/dsh-slate@0.1.2`）：`ops_bash` 执行 `npm run dist` 与 `icacls` 自动核对通过，孤立任务经行内「删除任务」移除。

---

## 历史原型基线（`prototype-plugin/` · 仅作历史对照）

以下留档来自早先原型验证阶段（与正式 `plugin/` 分离）：

- 原型三会话快照：[live-real-sessions.json](test-results/live-real-sessions.json)
- 原型独立重跑记录：[live-orders-pickup-independent.txt](test-results/live-orders-pickup-independent.txt)、[live-mobile-independent.txt](test-results/live-mobile-independent.txt)
- 原型手动覆盖保留与导航记录：[live-manual-preservation.txt](test-results/live-manual-preservation.txt)、[session-navigation.json](test-results/session-navigation.json)
- 原型视觉校验与截图：[details-ui.json](test-results/details-ui.json)、[mono-light.json](test-results/mono-light.json)、[mono-dark.json](test-results/mono-dark.json)、`previews/mono-light.png`、`previews/mono-dark.png`、`previews/details-01-overview.png`、`previews/details-02-edit-neutral.png`、`previews/details-03-navigation.png`

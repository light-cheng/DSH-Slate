# DSH-Slate 0.2.0 重构 SPEC

| 项 | 内容 |
|---|---|
| 状态 | 已批准（2026-11-28）。取代本地 0.2.0（schemaVersion 2）的旧版 SPEC；视觉约束同步落档于 `direction-approved.md` 的「0.2.0 定稿方向」 |
| 版本 | **0.2.0**（`plugin/package.json` 已是 `0.2.0`，不改版本号，不升到 `0.3.0`） |
| 线上基线 | npm `@lightcheng/dsh-slate@0.1.2`（`latest`）与 GitHub Release `v0.1.2`，状态 `schemaVersion: 1` |
| 被取代的实现 | 本地 `main` 上未发版的 4 个提交 `8038734`、`4a59e9a`、`a5ab409`、`956ab67`（磁盘结构 `schemaVersion: 2`）。本方案不为它们保留兼容义务，只要求读到它们的文件时不崩溃 |
| 宿主基线 | DeepSeek Harness `0.2.2-rc.5`，`engines.dsh` 保持 `>=0.2.1-rc.5 <0.3.0` |
| 兄弟插件基线 | DSH-Strata `0.5.1`（本地待发；`strataBudget` 与 `strata/fold-landed` 从 `0.4.1` 起就有）；DSH-Mem0 `0.5.0`（已发布） |
| 发布门禁 | 用户亲测确认并明确下令之前，不 `git push`、不打 tag、不建 Release、不 `npm publish` |

---

## 0. 术语

| 术语 | 含义 |
|---|---|
| 项目（Project） | 按 §2.6 身份规则归并的一组会话，用 `projectId`（`p` + 16 位十六进制）标识，与 Mem0 分区 id 相同 |
| 未归属项目 | 工作目录是 home 目录（且不在 git 中），或是 DSH 默认工作区的会话所归入的固定分组 |
| 实时轨 | 本进程内宿主事件驱动的增量状态更新 |
| 对账轨 | 周期性枚举全部会话，对指纹变化的会话做增量重算 |
| 需介入 | 状态属于 `error`、`approval`、`question`、`failing`、`interrupted` 之一 |
| 证据（Evidence） | 从真实 `tool/call` + `tool/result` 配对中提取的受关注命令的执行结果 |
| 快照（Snapshot） | Host 推给 Client 的只读聚合视图（§5.3） |
| 驻留（Dwell） | Dock 在有新情况时显示完整句 8 秒，然后回到短句 |

---

## 1. 重构目标与非目标

### 1.1 要解决的问题

本地 0.2.0 依赖模型调用 `project_progress_report` 汇报进度，带来四个问题：会漏报（模型不调用工具时侧栏空白）；占用每轮提示词与工具位；冷启动要专门开会话初始化；对已有会话和老会话看不见。

0.2.0 重构后，Slate 改为**纯宿主侧 0 Token 监控**。它只读宿主事件与本地会话记录，告诉用户三件事：哪些会话需要你、哪些在跑、哪些刚完成。项目之间用与 Mem0 相同的身份规则归并。

### 1.2 目标

| 编号 | 目标 |
|---|---|
| G1 | 对主对话 0 提示词注入、0 工具占位、0 Token 消耗，不打断 DeepSeek 前缀缓存 |
| G2 | 本进程会话的状态变化在 1 秒内反映到界面；跨进程会话和冷会话在一个对账周期内反映 |
| G3 | 多工作区、多 worktree 按项目归并，项目显示名与 Mem0 chip 逐字一致 |
| G4 | 界面只有右侧栏「项目」Tab、Composer Dock 和设置页三处，主体严守石墨单色 |
| G5 | Strata、Mem0 都是可选依赖：缺任一方时对应元素整块隐藏，Slate 单独安装 100% 可用 |
| G6 | 从 `0.1.2` 原地升级不丢用户手填的目标与验收标准，旧数据只读保留、可导出 |

### 1.3 非目标

- 不调用任何模型，不提供「AI 整理项目摘要」。项目背景只复用 Mem0 已有的摘要（Phase 2）。
- 不在 Slate 里执行审批（允许/拒绝），点击后跳转到原会话处理。
- 不自动续跑（不用 `agent.followup`），不做 429 自动恢复。
- 不做左侧导航大页、看板列、燃尽图、工时、项目总完成度百分比。
- 不往消息流、会话头部或宿主原生状态行注入内容。
- 不转述 Strata 的「已省」数字，不重复显示当前会话的上下文 %。
- 不提供 Task / Check / Issue 手工看板。`0.1.2` 的旧记录只读保留并支持导出（§2.9.4）。
- 不加「关键事件立即刷新」开关：实时事件永远立即生效，关掉它对用户没有价值。
- 不加侧栏宽度设置项。

### 1.4 已定决策（不再讨论）

| 编号 | 决策 |
|---|---|
| D1 | 方向采用 0 Token 全会话监控、多工作区视角、三件套弱耦合联动，不自建 LLM 摘要引擎 |
| D2 | 删除 `project_progress_report`、`project_progress_get` 两个工具，以及 `dsh-slate:project-progress` 系统提示段 |
| D3 | 图标定为 S1「刻度轨道」，细节见 §4.10 |
| D4 | 形态是纯右侧栏 Tab「项目」，顶部为 `当前项目 / 全部`、「更新于 …」和刷新按钮 |
| D5 | `当前项目` 分四段：锁定目标、需介入、会话列表、项目背景。`全部` 是可折叠的三态分组列表：需介入、运行中、近期完成 |
| D6 | Dock 挂在 `conversation.composer.dock`，`order: 0`。无边框灰字，短句不超过 12 个汉字且不带产品名 |
| D7 | 设置页挂在 `plugins.bundle.config`，用朴素卡片，通过 `ctx.configForms` 热保存 |
| D8 | 主体只用石墨灰阶。只有 18px Dock 图标在出现新完成时闪家族冰蓝：深色 `#7dd3fc`，浅色 `#38bdf8` |

### 1.5 旧实现退役清单（全部删除，进防回归门禁）

| 退役项 | 原位置 | 处理 |
|---|---|---|
| `project_progress_report` 工具 | `src/tool.js`、`index.js` | 删除文件与注册 |
| `project_progress_get` 工具 | `src/tool.js` | 删除 |
| 系统提示段 `dsh-slate:project-progress` | `src/prompt.js` | 删除文件 |
| `export const inject = ['tools']` | `index.js` | 改为 `[]`，不硬依赖任何服务 |
| 快速初始化（`quickInit`，会花 Token 的冷启动提示） | `src/bootstrap.js` 中的 `triggerQuickInit`、`buildQuickInitPrompt`、`detectOverviewFiles` | 删除 |
| 汇报证据核对（FR-05 旧版） | `src/evidence.js` 中的 `verifyReportedChecks`、`findMatchingExecution`、`extractCoreReportedCommand`、`segmentMatchesReported`；`src/domain.js` 中的 `commandsMatch` | 删除。证据直接来自真实工具结果，不再有「声明」需要核对 |
| Task / Check / Issue / ReportEvent 领域模型与全部编辑 RPC | `src/domain.js`、`src/rpc.js` | 删除（只留 legacy 读取，见 §1.6） |
| 「最近实测（未归档）」、关联任务、忽略 | `observedExecutions` 相关代码 | 删除，改为按会话显示证据 |
| `readSync`（为同步提示词服务） | `src/store.js` | 删除 |
| 工作区线索卡、快速初始化按钮、任务轴、验收记录区、待修问题区、交付摘要按钮 | `src/client.js` | 删除 |

### 1.6 存量代码去留表

| 文件 | 去留 | 说明 |
|---|---|---|
| `plugin/index.js` | **改造** | 只在 `ctx.inject(['connection'], …)` 内挂载全部能力；Headless（无 `connection`）时什么都不做。接收 `config` 参数，并监听 `loader/volatile-update` 热更新 |
| `src/tool.js` | **删除** | — |
| `src/prompt.js` | **删除** | — |
| `src/observer.js` | **保留并改造** | 保留 `SHELL_TOOL_NAMES`、`isInterestingShellCommand`、`isPureInspectionCommand`、分段与分词逻辑，以及 `pendingCalls` 上限 200 的 LRU 和 `session/disposed` 清理。`createPassiveObserver` 改造成实时轨的 shell 子处理器（§2.4.1），不再每条事件落盘 |
| `src/evidence.js` | **保留并裁剪** | 保留 `analyzeShellCommand`、`parseShellOutputStatus`（含 `masked` 判定）、`hasMaskedExitCode`、`summarizeOutput`、`runnerSignature`。`extractShellExecutions` 改造成纯函数 `extractShellPairs(events)`，供冷日志复用；它不能再读 `session.events` |
| `src/store.js` | **保留并改造** | 保留 `canonicalizeWorkspacePath`、`workspaceKey`（迁移时要算旧键）、`writeAtomicJson`、`acquireFileLock`、进程内队列 `enqueueInProcess`、`mutate`。存储根改为 `v3/`（§2.9）。删除 `readSync`、`observedExecutions` 和输出产物写入 |
| `src/domain.js` | **拆分** | `normalizeProject`（v1/v2 读取）、`normalizeAcceptanceCriteria`、`shortHash`、`sessionLabel`、`compactCommandTitle` 迁入 `src/legacy.js`；其余删除 |
| `src/bootstrap.js` | **拆分** | `collectGitSnapshot`（只取分支）、`resolveBrowserPeer`、`resolveWorkspaceId`、`formatOutputExcerpt`、`triggerFixSession`、`triggerTaskSession` 迁入 `src/dispatch.js`。两个提示词构造函数重写，不得提及任何 Slate 工具。`collectWorkspaceSessions` 中的 `session/list` 调用与 `blank` / `origin === 'subagent'` / 已归档过滤迁入 `src/discovery.js` |
| `src/rpc.js` | **保留骨架** | 保留 `ctx.connection.fetch.register` 的 RPC（`POST`）与 SSE（`GET`）注册、`rpcSuccess` / `rpcFailure`、20s keepalive、`abort` 清理。分发表按 §5.2 重写；SSE 改为全局快照流 |
| `src/export.js` | **保留（限 legacy）** | `formatDeliveryMarkdown`、`sanitizeLocalPaths` 只用于设置页「旧版记录 → 复制为 Markdown」 |
| `src/client.js` | **重写** | 保留：`isLiveHostOrigin`（`http:` / `https:` / `dsh-app:`）、相对路径 `resolveApiUrl`、SSE + `3s → 6s → 12s` 退避轮询与隐藏时暂停、locale 探测链、`openSession` 与 `openTabIn` 跨会话保持、首次 `requestWidth(420)`（不覆盖用户拖动）、`TabTitle`。其余全部重写 |
| `src/styles.css` | **重写** | 保留「禁止 `word-break: break-all`」门禁 |
| `src/i18n/{index,zh,en}.js` | **保留基建，重写词典** | 键集一致性校验继续生效 |
| `lib/client.js` | 构建产物 | 由 `scripts/build.mjs` 生成 |
| `cordis.patch.yml` | **改造** | 增加 `config` 默认值（§4.9.3） |
| `scripts/verify.mjs` | **保留并扩展** | 加入 §4.12 的静态门禁 |
| `scripts/ui-stress-test.mjs` | **重写** | 按 §6.3.2 |
| `scripts/e2e-v02.mjs`、`e2e-dsh.mjs`、`e2e-autoflow.mjs` | **删除** | 由 `scripts/e2e-020.mjs` 取代 |
| `test/prompt-bootstrap.test.mjs` | **删除** | 由 `test/zero-token.test.mjs` 取代 |
| `test/domain.test.mjs` | **改为** `test/legacy.test.mjs` | 覆盖迁移 |
| `test/observer.test.mjs`、`store.test.mjs`、`rpc.test.mjs`、`i18n-export.test.mjs` | **保留并改造** | 保留锁、原子写、协议识别、噪声过滤用例 |
| 新增 | — | `src/vendor/project-scope.js`、`src/identity.js`、`src/discovery.js`、`src/coldlog.js`、`src/tracker.js`、`src/reconcile.js`、`src/state-machine.js`、`src/snapshot.js`、`src/interop.js`、`src/settings.js`、`src/redact.js`、`lib/config.js`、`icon.svg` |
| `prototype-plugin/` | 不动 | 仍只作历史参考 |

### 1.7 旧需求编号去向

| 旧编号（本地 0.2.0） | 去向 |
|---|---|
| FR-01 项目隔离 | 由新 FR-05 取代（按项目身份归并，不再按 realpath 隔离） |
| FR-02 / FR-09 / FR-10 汇报工具、提示词、`project_progress_get` | 退役 |
| FR-03 动态更新与恢复 | 并入新 FR-03 / FR-04 / FR-17 |
| FR-04 用户编辑 | 收敛为新 FR-09（只保留目标与验收标准） |
| FR-05 证据核对 | 改造为新 FR-08（直接取真实结果，防掩盖退出码） |
| FR-06 问题与验收记录 / FR-14 行动闭环 | 退役；派发与新建修复会话保留为新 FR-13 |
| FR-07 会话导航 | 保留为新 FR-12 |
| FR-11 完整输出查看 | 改造为新 FR-14（按需从日志或内存取，不再落盘产物） |
| FR-12 子路径与 SSE 节流 | 保留为新 FR-17 |
| FR-13 被动实测 | 并入新 FR-02 / FR-08 |
| FR-15 双语 | 保留为新 FR-19 |
| FR-16 交付摘要导出 | 只留给 legacy 导出（新 FR-10） |

---

## 2. 核心架构与 0 Token 采集管线

### 2.1 总览

```
             ┌──────────── Host 进程（带 connection 的 Web / Desktop） ───────────┐
 session/event ──► tracker（实时轨，O(1) 内存更新） ─┐                              │
 strata/fold-landed ──────────────────────────────────┤                              │
                                                      ▼                              │
 定时器 / 刷新按钮 ──► reconcile（对账轨） ──► SessionIndex（内存，≤2000） ──► snapshot ─┼─► SSE / RPC ─► Client
     │  workspaceRegistry / ctx.sessions / session/list                   ▲          │      （侧栏 + Dock）
     │  session_projcache 指纹 ──► coldlog（多帧 zstd 尾部解码）             │          │
     └──► identity（vendor/project-scope） ─────────────────────────────────┘          │
 interop：strataBudget.pressure / mem0Context（Phase 2）                               │
 state/projects/<projectId>.json（目标，加锁原子写）   cache/sessions.json（可重建）    │
             └─────────────────────────────────────────────────────────────────────────┘
```

### 2.2 0 Token 硬约束

1. 不调用 `ctx.tools.register`、`ctx.systemPrompt.section`，不监听 `system-prompt/assemble`，不往 runtime context 里放任何东西。
2. 不调用模型，不用 `agent.followup`，不向任何会话追加消息。**唯一例外**是用户在界面上明确点击「新建会话修复」或「派发」（FR-13）：这会创建会话并投递提示词，Token 由那条新会话或用户选定的会话消耗。
3. 事件处理器第一行就按类型白名单过滤（§2.4.1），不处理流式 chunk，不克隆 `session.events`。
4. 验收方式：同一脚本在装与不装 Slate 两种情况下跑，组装后的系统提示词字节 SHA-256 相同、工具列表相同（AC-01）。

### 2.3 挂载与进程模型

- `index.js` 中 `inject = []`。`apply(ctx, config)` 只在 `ctx.inject(['connection'], …)` 回调里挂载 tracker、reconcile、RPC 和 SSE。
- Headless 进程不挂载任何东西。它的会话由 Web / Desktop 进程在对账轨上通过磁盘读到。
- 同一台机器可能有多个带 `connection` 的进程（desktop 与 web profile 共用 `DSH_HOME`）：
  - 用户数据（目标）的写入走文件锁和原子写；
  - 派生缓存允许后写者覆盖。
- 不读 `ctx.storage` 和 `dsh-storage-json`，原因见本地 0.2 SPEC §7：它们按单进程单写者设计。
- 宿主自带服务晚于插件 `apply` 就绪（M0 实测）：web 进程里 `apply` 时只有 `sessions`、`sessionProjections`、`configEditor` 可用；`typertGateway`、`workspaceRegistry`、`workingDirectory`、`workspaceChanges`、`sessionPersistence`、`agents`、`userQuestions`、`connection` 要几秒后才就绪。一律在使用时用 `ctx.get?.(name)` 取，或用 `ctx.inject([...])` 条件挂载；`apply` 时取不到不算错误。

### 2.4 双轨采集

#### 2.4.1 实时轨（tracker）

用 `ctx.inject(['sessions'], …)` 条件注册 `sessionCtx.on('session/event', (session, event) => …, { global: true })`。回调签名是两个位置参数，已核实。同时注册 `session/disposed` 做清理。

事件类型白名单（不在表中的直接 `return`）：

| 事件 | 用途 |
|---|---|
| `turn/start` `{ turn }` | 进入 `running`，清掉本轮的审批、提问和报错标记 |
| `turn/end` `{ turn, reason }` | 按 `reason.kind` 迁移（§2.7.2）。如有 Strata，在这一刻采一次水位。同一时刻读一次 `ctx.sessionProjections.stateOf(session, 'turnOutline')`，取最后一轮的 `response` 作为「进展」一句（P17） |
| `tool/call` `{ turn, step, callId, name, arguments }` | 只看三类：`SHELL_TOOL_NAMES` 的命令（0.2.2-rc.5 的 shell 工具名是 `bash`，`arguments` 是 JSON 字符串）；`name === 'ask_user_question'`（进入 `question`，P18）；需要审批的调用（与 `approval/asked.callId` 配对） |
| `tool/result` | 与 `pendingCalls` 配对生成证据；结束同一 `callId` 的审批或提问挂起 |
| `approval/asked` `{ id, toolName, callId?, reason? }` | 进入 `approval`（P2） |
| `approval/decided` `{ id, outcome }` | 同一 `id` 的审批结束，离开 `approval`。`outcome ∈ allowed-once / rejected / cancelled / unavailable`；Headless 没有应答者时立即为 `unavailable` |
| `todo/write` `{ todos: [{ content, status }] }` | 记 todo，以最后一条为准（P6）。不解析 `todo_write` 的参数字符串 |
| `llm/retry` | 记 `retryCount`，状态仍为 `running`，**不算报错** |
| `assistant/message` | 只在拿不到 `turnOutline` 时使用：取最终文本的第一句，脱敏后截到 120 字，作为「进展」一句 |
| `user/message` 且 `source.kind === 'user'` | 首条消息用于识别机器会话、兜底标题。`source.kind === 'runtime-context'` 的快照**一律忽略**（interop §1 规则） |
| `workspace/changes` `{ turn }` | 下一 tick（`setTimeout 0`）调 `ctx.get('workspaceChanges')?.summary(session.id, event.seq)`，取 `{ total, added, deleted, files[].path }`；在事件回调里同步调用会返回 `undefined`（P5）。summary 里的 `cwd` 是绝对路径，直接丢弃。只有 web / desktop Profile 装了该插件，Headless 会话没有这条事件 |

`agent/status`、`agent/error` 是 `ctx.on` 的全局事件，不是会话事件，Slate 不订阅；报错只看 `turn/end` 的 `reason.kind === 'error'`（P4）。

**挂起轮询（P18）**：只在索引里有 `running` 会话时，每 1 秒读一次 `ctx.get('typertGateway')?.getPendingRemoteEvents()`。它是纯内存调用，返回 `{ event, agentId }[]`：`user-questions/request` 驱动 `question`，`approval/request` 作 `approval` 的兜底（§2.7.2）。没有 `running` 会话时不设定时器。挂起状态的变化没有事件通知，这是唯一来源。

性能约束：处理器同步执行，不 `await`，不写盘，平均耗时 < 0.2ms。写回 SessionIndex 后标脏；快照推送以 250ms 合并一次。

#### 2.4.2 对账轨（reconcile）

每个对账周期执行一次：

1. **枚举**：`workspaceRegistry.list()` 中各工作区的 `sessionIds`，并上 `ctx.sessions` 的活跃会话，按 id 去重，再减去 `registry.archivedSessionIds`。
2. **元数据**：通过 `typertGateway` 调一次 `session/list`（`args: { _request: {} }`，8s 超时，复用 `resolveBrowserPeer`），返回 `{ items: [...] }`。每项取 `projections.values.title`、`cwd`、`blank`、`origin`、`updatedAt`（毫秒数字）、`running`、`agentAvailable`。没有 `displayTitle`，那是 Client 端派生的字段（P9）。同一 `DSH_HOME` 下 Headless 进程写的会话也会列出。取不到时用 registry 和 projcache 兜底。
3. **过滤**（§2.5.3）。
4. **指纹比对**：
   - 活跃会话用事件计数或 revision；
   - 冷会话用 `session_projcache/sessions/<id>.json` 的 `(mtimeMs, size)`，没有 projcache 时用日志文件的 `(mtimeMs, size)`。
   - 指纹不变的会话跳过。
5. **重算**：
   - 活跃会话以 tracker 的结果为准，只刷新标题和分支；
   - 冷会话先读 projcache 快路径，日志指纹变了才解码尾部帧（§2.5.4）。
6. **归并**：重算项目身份（§2.6）与需介入集合。快照 revision 有变化才推送。

调度约束：

- 每处理一个会话就让出事件循环（`setImmediate`）；
- 每个周期最多做 20 次冷解码，剩下的排到下个周期；
- 同一时刻只跑一个对账（单飞锁）；周期到了而上一轮还没结束就跳过这一拍。

#### 2.4.3 节律、暂停与冻结

| 规则 | 行为 |
|---|---|
| 周期 | `refreshSeconds` 可选 `10 / 30 / 60 / 300 / 0`，默认 `60`。`0` 表示手动：没有定时器，只有实时轨和刷新按钮 |
| 窗口不可见 | Client 在 `visibilitychange` 时调 RPC `presence`，并每 60s 心跳一次。Host 只有在「至少一个订阅者可见」时才运行定时对账；实时轨始终运行（只改内存，代价可忽略） |
| 恢复可见 | 距上次对账已超过一个周期就立即对账一次 |
| 刷新按钮 | RPC `refresh`，立即做全量对账，每个 Client 3 秒内最多一次 |
| 悬停冻结 | Client 端规则（§4.5），Host 照常对账 |
| 界面不显示倒计时 | 只显示「更新于 …」 |

### 2.5 会话发现与冷历史读取

#### 2.5.1 数据源优先级

| 字段 | 优先级 |
|---|---|
| 标题 | `session/list` 的 `projections.values.title` → projcache `rows.title.val` → `header.title` → 首条用户消息前 40 字 → `会话 <短ID>`（`session/list` 没有 `displayTitle`，P9） |
| 工作目录 | 活跃会话用 `workingDirectory.get(session)`，用 vendor 的 `sessionWorkingDirectory` 规则，`cd` 后会跟随；冷会话用 `session/list` 的 `cwd`，其次 `sessionPersistence.readHeader(id).cwd`，再次冷日志首帧 header 行的 `cwd` |
| 最近活动 | tracker 事件时间 → `session/list.updatedAt`（毫秒数字）→ 日志 `mtimeMs`（projcache 没有更新时间字段） |
| 运行状态 | tracker → 冷日志尾部（§2.5.4） |

#### 2.5.2 projcache 快路径

读 `$DSH_HOME/storages/session_projcache/sessions/<id>.json`：单文件大于 1 MiB 跳过；解析失败按「无 projcache」处理。

- 结构（P7 实测，约 5–6 KB）：`{ version: 7, record: { identity: { formatVersion, createdAt, cwd, isSeeded, inheritedEventCount }, rows: { <key>: { ver, seq, val } } } }`。
- Slate 用到的 rows：`title`、`turnBoundary`（`{ openTurnStartSeq, lastStepStartSeq, lastStepBoundary, lastTurn }`）、`todos`、`approvalState`、`workingDirectory`、`llmRetry`；web 会话另有 `turnOutline`（形状同 `stateOf`）。`userQuestions` 只记 timed 版本的提问，不用。
- 没有更新时间字段：最近活动用 `session/list.updatedAt` 或文件 `mtimeMs`。
- `rows.*.seq` 小于日志末尾时视为过期。被强杀的进程，其记录可能停在 `seq: -1`（全空）；所以判断 `interrupted` 必须读日志尾部，不能只看 projcache。
- 只要 projcache 能回答标题、轮次和 todo，且不需要判断中断，就**不解码日志**。

#### 2.5.3 过滤规则

以下会话不进入索引：

1. `session/list` 标为 `blank: true`，或 `origin === 'subagent'`；
2. 已归档（`archivedSessionIds`）；
3. 机器维护会话：首条 `source.kind === 'user'` 的用户消息文本以 `^\[dsh-[a-z0-9-]+:delegated\s+[a-z0-9_-]+\]` 开头，或会话标题匹配同一正则（例如 `[dsh-mem0:delegated review]`）。普通用户会话不受这条影响；
   - 首条用户消息只看 `source.kind === 'user'` 的那条，`runtime-context` 快照不算；
   - 冷会话拿不到首条消息时只按标题判断；
4. 拿不到工作目录，且也不在任何工作区里。

Slate 自己派发的会话不加机器前缀，按普通会话显示。

#### 2.5.4 多帧 zstd 冷读

- 路径：`$DSH_HOME/sessions/<escaped-path>/<session-id>/session.v4.jsonl.zstd`。实际以 `sessionPersistence` 给出的位置为准；拿不到再按目录规则查找。
- 该文件由多个 zstd frame 首尾拼接而成（实测 5–17 帧）。`zlib.zstdDecompressSync` 和流式的 `zlib.createZstdDecompress()` 都只解第一帧（P8 实测），所以**禁止整文件直接解压**。
- 首帧只含 header 行 `{ "type": "session", "version": 4, "id", "createdAt", "cwd", "isSeeded", "delegationDepth" }`，冷会话的 cwd 可以直接取这一行。
- **帧索引**：从文件头开始走帧结构，不靠在字节流里搜魔数：
  - 普通帧：读魔数 `0x28 0xb5 0x2f 0xfd` → 解析 Frame_Header（描述符、窗口、字典 id、内容大小字段长度）→ 逐个读 3 字节 Block_Header，取 `Block_Size` 和 `Last_Block` 位 → 可选的 4 字节校验和。
  - 可跳过帧（魔数 `0x184D2A50`–`0x184D2A5F`）按长度字段跳过。
  - 结构不合法时停在已知的最后一个完整帧，并把文件标为「尾部损坏」。
- **增量**：帧索引按 `(path, size, mtimeMs)` 缓存。文件变大时从上次的末尾偏移继续走，日志是只追加的。
- **尾部解码**：从最后一帧向前逐帧解压，直到满足以下任一条件：拿到最后一个 `turn/start` 之后的全部事件；解压量达到 8 MiB；已到文件头。
- **上限**：压缩体大于 64 MiB 的日志不解码，只用标题和元数据；解码结果放入 LRU（6 条，合计不超过 48 MiB）。
- **可用性**：P8 已确认 DSH `0.2.2-rc.5` 的宿主 Node（Electron-as-node `v24.21.0`）有 `zlib.zstdDecompressSync`，`coldHistory = true`。以下降级保留，以防未来版本缺失：没有 `zlib.zstdDecompressSync` 时，冷会话只显示标题与时间，状态记 `idle`，快照里 `capabilities.coldHistory = false`。界面不提示，按降级处理。
- 解码出的 JSONL 逐行解析，坏行跳过。同一套 `extractShellPairs`、todo 和审批提取逻辑与实时轨共用（纯函数）。

### 2.6 项目身份归属模型

#### 2.6.1 规则（与 `DSH-Mem0/lib/project-scope.js` 完全一致）

1. 先求工作目录的 realpath。若它是 DSH 默认工作区（`workspaceRegistry.state.defaultWorkspaceId` 对应的工作区，或标题仍是 `default-workspace` 的工作区），直接归入**未归属项目**。
2. 并发执行 `git -C <dir> rev-parse --show-toplevel --git-common-dir` 与 `git config --get remote.origin.url`，超时 2s，使用 vendor 的 `gitEnv()`（去掉 `GIT_DIR` 等变量，关闭交互提示和可选锁）。
3. 有 `origin`：`projectId = p + sha256('git:' + normalizeGitRemote(origin))[:16]`，`name = displayName(remote)`。
4. 否则有仓库：`projectId = p + sha256('root:' + normalizePath(commonDir || root))[:16]`。同一仓库的多个 worktree 共用 `--git-common-dir`，自然归为一个项目。
5. 否则：如果目录是 home，归入**未归属项目**；不是就用 `cwd:` 路径哈希。
6. `root` 与 `cwd` 两种 id 记为 git 项目的 aliases。某个 id 命中已记录 git 项目的 alias 时，按那个 git 项目归并（与 Mem0 的 `#canonical` 规则相同）。

#### 2.6.2 实现约束

- `src/vendor/project-scope.js` **原样拷贝** Mem0 的 `lib/project-scope.js`，文件头写明来源提交号与 sha256。Slate 只用其中的纯函数与 `gitQuery`：`normalizeGitRemote`、`normalizePath`、`projectIdentity`、`dshDefaultWorkspaces`、`sessionWorkingDirectory`、`displayPath`、`gitQuery`。
- 缓存与解析器由 Slate 自己的 `src/identity.js` 实现，不复用 Mem0 的 `ProjectResolver`，因为它的缓存上限 `MAX_CACHED = 64` 对全工作区视角太小：
  - 按 cwd 缓存 512 条，TTL 10 分钟；git 超时的结果只缓存 60 秒；
  - 已记录项目（name、kind、aliases）存入 `v3/state/known-projects.json`。
- **显示名逐字对齐 Mem0 chip**：`name.replace(/\s+/g, ' ').trim().slice(0, 40)`。
  - 注意：`normalizeGitRemote` 会把路径转成小写，所以 origin 为 `github.com/light-cheng/DSH-Slate` 的项目，Mem0 与 Slate 都显示 `dsh-slate`；没有 origin 的仓库保留文件夹原有大小写。Slate 不得自行美化。
- 未归属项目的显示名：zh「未归属项目」，en「No project」；`kind = 'unassigned'`，固定 `projectId = 'unassigned'`。
- Phase 2 时，若 `mem0Context.projectOf()` 有答案，优先用它的 `projectId` 和 `name`（§3.3），以消除两边 known 表不同带来的差异。

### 2.7 统一会话状态机

#### 2.7.1 状态与优先级

| 优先级 | 状态 | 中文标签 | 英文标签 | 分组 | 颜色 |
|---|---|---|---|---|---|
| 1 | `error` | 报错 | Error | 需介入 | `state-error-primary` |
| 2 | `approval` | 待审批 | Needs approval | 需介入 | `state-warn-primary` |
| 3 | `question` | 待回答 | Needs answer | 需介入 | `state-warn-primary` |
| 4 | `failing` | 未通过 | Failing | 需介入 | `state-error-primary` |
| 5 | `interrupted` | 中断 | Stopped | 需介入 | `state-warn-primary` |
| 6 | `running` | 运行中 | Running | 运行中 | `label-primary` |
| 7 | `done` | 已完成 | Done | 近期完成 | `label-tertiary` |
| 8 | `idle` | 空闲 | Idle | 不进 `全部` | `label-dimmed` |

#### 2.7.2 迁移表

| 触发 | 条件 | 新状态 |
|---|---|---|
| `turn/start` | — | `running`，清除 `approval`、`question`、`error`，保留证据 |
| 审批挂起（`approval/asked`；兜底：pending 列表出现该会话的 `approval/request`） | 会话为 `running` | `approval`，记 `{ callId, toolName, command ≤120, askedAt }` |
| 审批决议（同一 `id` 的 `approval/decided`，或同一 `callId` 的 `tool/result`，或 pending 列表里该会话的 `approval/request` 消失） | — | `running` |
| 提问挂起：活跃会话出现 `name === 'ask_user_question'` 的 `tool/call`（立即生效），或 pending 列表出现该会话（`agentId`）的 `user-questions/request`（方案审阅只有这一路，P18） | 会话为 `running` | `question`，记 `{ callId?, askedAt }`。不用 `userQuestions.active` 投影（阻塞式提问不进入它），也不用文本启发式猜 |
| 提问解除：同一 `callId` 的 `tool/result`，或 pending 列表里该会话的 `user-questions/request` 消失 | — | `running` |
| `llm/retry` | — | 保持 `running`，`retryCount + 1` |
| `turn/end`，`reason.kind` 为 `completed` 或 `max-tokens` | 本轮最后一条受关注证据是 `failed`，且之后没有同一 `runnerSignature` 的 `passed` | `failing` |
| `turn/end`，`reason.kind` 为 `completed` 或 `max-tokens` | 其他情况 | `done`，记 `doneAt` |
| `turn/end`，`reason.kind === 'aborted'` 且 `reason.reason.kind` 为 `user`、`parent` 或 `hook` | — | `idle`（主动停止，不算需介入） |
| `turn/end`，`reason.kind === 'aborted'` 且 `reason.reason.kind === 'disposed'` | 宿主关停时中止 | `interrupted` |
| `turn/end`，`reason.kind === 'error'` | — | `error`，记 `{ code, message ≤120 }`，取自 `reason.error` |
| `turn/end`，`reason.kind === 'blocked'` | — | `error`，code 记为 `blocked` |
| `turn/end`，`reason.kind === 'interrupted'` | 恢复会话时补写，或宿主冷读时合成 | `interrupted` |
| `turn/end`，`reason.kind === 'forked'` | 只出现在 fork seed | 忽略，不改状态 |
| 冷读：日志尾部是 `turn/start` 而没有 `turn/end` | 会话不在 `ctx.sessions`，且最后一条事件早于 2 分钟前（进程被强杀就是这种情况） | `interrupted` |
| 冷读：尾部有未决审批（`approval/asked` 没有对应的 `approval/decided`），或未配对的 `ask_user_question` 调用 | 会话不在内存中 | `interrupted`（进程已经不在，审批不会再生效） |
| 时间推移 | `done` 且 `now - doneAt > recentDoneHours` | `idle` |
| 时间推移 | 需介入状态持续超过 7 天，期间没有新事件 | `idle`，避免永久堆积 |
| 归档、删除、被过滤 | — | 移出索引 |

没有「标为已看」：需介入状态由下一次 `turn/start` 自然解除，或用户在 DSH 里归档会话。

#### 2.7.3 防误报边界

1. `llm/retry` 只要没有终止就不算报错；用户中止不算报错。
2. 只有 `isInterestingShellCommand` 为真的命令才能产生 `failing`。纯探测命令（`isPureInspectionCommand`）失败一律忽略；`parseShellOutputStatus` 返回 `masked`（`|| true`、`set +e`、`; exit 0` 等掩盖）时既不算通过也不算失败。
3. 同一轮内，后来同一 `runnerSignature` 的 `passed` 覆盖先前的 `failed`。
4. runtime-context 快照不算用户输入，也不触发任何状态变化。
5. 断线重连或页面重载时，首次看到的事件如果早于 15 秒前，只更新状态，不触发 Dock 驻留或冰蓝闪动。
6. Dock 统计不含 Dock 所在的当前会话（它就在用户眼前）；侧栏 `当前项目` 照常列出。
7. 同一会话 id 出现在多个工作区里时只算一次，以 registry 中最近一次活动所在的工作区为准。

### 2.8 证据提取（全部 0 Token）

| 来源 | 提取内容 | 上限 |
|---|---|---|
| shell `tool/call` + `tool/result` | `Evidence { id, callId, toolName, command（脱敏，≤200）, status: passed/failed, exitCode, summary（≤360）, counts?, at, source: live/log }`。`counts` 从输出里识别 `N/M passed`、`Tests: N passed`、`N passing` 等常见格式，识别不到就不填。退出码取输出末尾的 `[exit code: N]`：0.2.2-rc.5 实测非零退出时 `tool/result.isError` 仍为 `false`，前面可能有一段 `[stderr]`。被中止的调用是 `isError: true`、文本 `Error: tool call aborted`，不产生证据 | 每会话 5 条，滑动窗口 |
| 完整输出 | 实时轨中长度超过 360 字的输出原文放进内存环形缓冲：20 条，每条 ≤ 64 KiB，脱敏后存。冷会话不落盘，按需从日志读（FR-14）。宿主 0.2.2-rc.5 的单条 bash 结果上限约 49 KB，64 KiB 是防御性上限（截断由单元测试覆盖） | — |
| `todo/write` 会话事件的 `todos`（冷会话读 projcache `rows.todos`） | `{ done, total, current（in_progress 项，≤40） }` | 每会话 1 份 |
| `workspace/changes` + `workspaceChanges.summary` | `{ total, added, deleted, top: ≤5 个 files[].path }`，字段名与宿主一致，路径已是相对路径（P5）。Headless 会话和冷会话隐藏 | 每会话保留最后一轮 |
| `strata/fold-landed` | `{ foldId, tier, topic（≤60，脱敏）, at }`，**不存 `summary` 原文** | 每会话 3 条 |
| `turnOutline` 最后一轮的 `response`（活跃会话用 `stateOf`，冷会话用 projcache `rows.turnOutline`），没有时用 `assistant/message` 最终回复的第一句 | 进展一句（≤120，脱敏，home 路径显示为 `~`）（P17） | 每会话 1 句 |

### 2.9 持久化模型与 0.1.2 迁移

#### 2.9.1 存储布局

```
${DSH_HOME}/storages/dsh-slate/
  projects/<workspaceKey>.json        # 旧：0.1.2 的 v1 与本地未发版的 v2。只读，0.2.0 永不写、永不删
  outputs/<workspaceKey>/             # 旧：输出产物。只读，不删
  v3/state/projects/<projectId>.json  # 新：用户数据（目标），加锁原子写
  v3/state/projects/<projectId>.lock
  v3/state/known-projects.json        # 新：项目名与 aliases，加锁原子写
  v3/cache/sessions.json              # 新：派生缓存（可重建），无锁原子写，≤2 MiB，cacheVersion 不匹配就丢弃
```

#### 2.9.2 项目状态（`schemaVersion: 3`）

```jsonc
{
  "schemaVersion": 3,
  "projectId": "p0123456789abcdef",
  "name": "dsh-slate",
  "kind": "git",                       // git | root | cwd
  "aliases": ["p…", "p…"],
  "goal": {                            // null 表示未设定
    "text": "≤120 字",
    "criteria": ["≤10 条，每条 ≤120 字"],
    "source": "user",                  // user | legacy
    "updatedAt": "ISO"
  },
  "migratedFrom": [{ "legacyKey": "…24hex", "schemaVersion": 1, "at": "ISO" }],
  "revision": 3,
  "createdAt": "ISO",
  "updatedAt": "ISO"
}
```

目标只能由用户设定，没有任何自动来源可以覆盖它。Mem0 的项目背景在界面上单独显示（§4.2 第 4 段），不写入 `goal`。

#### 2.9.3 迁移流程（首次为某个 `projectId` 建状态时执行一次）

1. 收集映射到该 `projectId` 的全部工作区路径：registry 中的工作区，以及索引里会话的 cwd。分别求 `workspaceKey(canonicalizeWorkspacePath(p))`，在 `projects/` 下找旧文件。
2. 用 `legacy.normalizeProject(raw, { upgradeSchema: false })` 读取。v1（0.1.2）和 v2（本地未发版）都能读；解析失败就跳过，记一条 debug 日志。
3. 选目标：优先 `manualOverrides.goal === true` 的文件，按 `updatedAt` 取最新；其次取非空 `goal` 中最新的一条。`acceptanceCriteria` 跟随同一个文件。`source` 记为 `legacy`。
4. 写 v3 状态，记录 `migratedFrom`。旧文件不改、不删、不移动。
5. 旧的 Task / Check / Issue **不进入**新模型，见 §2.9.4。

#### 2.9.4 旧记录只读导出

设置页「旧版记录」卡片（§4.9）列出全部 v1/v2 旧文件：只显示工作区文件夹名（`basename`）与未验收任务数、未解决问题数。每行提供「复制为 Markdown」，调用 `formatDeliveryMarkdown`，导出内容已去掉本机路径。没有旧文件时整张卡片隐藏。

#### 2.9.5 旧工具残留

老会话的历史里留有 `project_progress_*` 调用，这些只是历史，不做处理。恢复这些会话后，模型若再调用这两个工具，宿主会返回「未知工具」，Slate 不另做兼容。

### 2.10 宿主接口探针清单（M0 已完成，原样样本见 `.scratch/v0.2.0-refactor/probes.md`）

| 编号 | 接口 | 状态 | 不可用时的降级 |
|---|---|---|---|
| P1 | `sessions.on('session/event', (session, event), { global: true })` | 已核实（HANDOFF §3） | — |
| P2 | `approval/asked` 及其决议事件的名称与载荷（含 `callId`） | M0 实测可用：`approval/asked { id, toolName, callId?, reason? }`、`approval/decided { id, outcome }` 是会话事件，也落日志；在线时 pending 列表另有 `approval/request` | 用「需审批工具的 `tool/call` 之后迟迟没有 `tool/result`，且没有 `turn/end`」判定 |
| P3 | `turn/end` 结束原因字段（完成、中止、错误） | M0 实测可用：`reason.kind ∈ completed / aborted / blocked / error / max-tokens / interrupted / forked`；`aborted.reason.kind ∈ user / parent / hook / disposed` | 没有原因字段时，按「本轮出现过 `agent/error` / `isError`」判定 `error` |
| P4 | `agent/status` / `agent/error` 是会话事件还是 `ctx.on` 全局事件 | M0 实测：`ctx.on` 全局事件，不是会话事件；不订阅，只用 P3 | 只用 P3 |
| P5 | `workspace/changes` 事件名与载荷 | M0 实测可用（限 web / desktop 活跃会话）：载荷 `{ turn }`，明细下一 tick 从 `workspaceChanges.summary` 取 | 隐藏文件改动 |
| P6 | `todo_write` 的 `tool/call` 参数结构 | M0 实测可用：改用 `todo/write { todos }` 会话事件；冷会话读 projcache `rows.todos` | 隐藏 todo |
| P7 | `session_projcache/sessions/<id>.json` 字段 | M0 实测可用：结构见 §2.5.2；没有更新时间，强杀进程的记录可能停在 `seq: -1` | 每个周期都按日志指纹判断 |
| P8 | DSH 自带 Node 是否有 `zlib.zstdDecompressSync` | M0 实测可用：Node `v24.21.0` 有；同步与流式解码都只解首帧，按帧结构逐帧解码 | `coldHistory = false` |
| P9 | `typertGateway` 的 `session/list` 字段（`blank`、`origin`、`displayTitle`、`projections`、`updatedAt`） | M0 实测可用：有 `cwd`、`running`、`agentAvailable`、`projections.values.title`，`updatedAt` 为毫秒数字；**没有 `displayTitle`** | 用 registry 与 projcache |
| P10 | `workspaceRegistry.list()`、`archivedSessionIds`、`state.defaultWorkspaceId` | 已核实（Slate 与 Mem0） | — |
| P11 | `workingDirectory.get(session)` | 已核实（Mem0） | 用 `header.cwd` |
| P12 | `strataBudget` v1：`pressure` / `allowance` / `countTokens`，同步、无 I/O、不抛错 | 已核实（`DSH-Strata/lib/budget.js`） | 隐藏水位 |
| P13 | `strata/fold-landed` 载荷 | 已核实（`DSH-Strata/lib/l2.js:417`） | 无阶段记录 |
| P14 | `conversation.composer.dock` 的 `props.sessionId` 与 `order` | 已核实（Strata `order: -0.5`，Mem0 `order: -1`） | — |
| P15 | `configForms.get(id)` 的 `getSnapshot` / `subscribe` / `mutate(ops, revision)` | 已核实（Strata `client.js:832`） | 设置页只读 |
| P16 | `loader/volatile-update` 热更新配置 | 事件可用，取值待 M4 实机验证（M0：`configEditor.edit()` 后收到事件，`paths = [[]]`；函数式插件的 `config` 对象未见新值） | 保存后提示「重启 DSH 后生效」 |
| P17 | `turnOutline` 投影的读取方式 | M0 实测可用（限 web / desktop）：活跃会话 `sessionProjections.stateOf(session, 'turnOutline')` → `{ turns: [{ turn, seq, prompt, response }], draft }`；web 会话的 projcache 有该行；不进 `session/list` | 用 `assistant/message`（实时）或冷日志尾部 |
| P18 | 交互式提问工具或方案审阅（`dsh-plan-mode`）的挂起信号 | M0 实测可用，**实现 `question`**：`typertGateway.getPendingRemoteEvents()` 里的 `user-questions/request`，加上 `ask_user_question` 的 `tool/call` | 不实现 `question` 状态 |
| P19 | `sidebarRight.openTabIn` / `tabsIn` / `mounted` | 已核实（`client.js:2940`） | — |
| P20 | `ctx.connection.fetch.register` 鉴权（未认证返回 401） | 已核实（HANDOFF §5） | — |

---

## 3. 三件套弱耦合互操作契约（Slate × Strata × Mem0）

### 3.1 原则

1. 全部依赖都是可选的：服务每次使用时用 `ctx.get?.(name)` 取（对方可能后加载），事件用 `ctx.on(name, …)`。不放进 `inject`。
2. 只读、同步、不做 I/O、不抛错。凡是放在渲染或对账路径上的调用，都按这个标准要求对方；Slate 自己调用时仍包一层 `try/catch`。
3. 对方不存在时整块隐藏，不显示 `0`、`—` 或「未安装」占位。唯一例外是设置页「联动」卡片里的一行灰字。
4. 不转述对方的业务数字（Strata 的「已省」、Mem0 的召回数等）。
5. 版本守卫：服务对象的 `version` 不等于约定值时，按「不存在」处理。
6. 宿主自带的服务（`typertGateway`、`workspaceRegistry`、`workspaceChanges` 等）同样可能晚于插件 `apply` 就绪（§2.3），一律在使用时再取。

### 3.2 Phase 1（只改 Slate，Strata 与 Mem0 零改动）

| 能力 | 接口 | 用法 |
|---|---|---|
| 上下文水位 | `ctx.get('strataBudget')?.pressure(session)`，要求 `version === 1` | 只对 `ctx.sessions.get(id)` 拿得到的活跃会话调用；只在 `turn/end` 和对账时采样，缓存 `{ ratio, at }`，渲染时不调用。显示阈值固定按 `ratio`：`< 0.65` 隐藏，`≥ 0.65` 用 warning，`≥ 0.75` 用 error。**不使用 `stage`**，因为它跟随 Strata 的可调设置，可能和用户定的 65% / 75% 对不上 |
| 阶段里程碑 | `ctx.on('strata/fold-landed', p)`，载荷 `{ sessionId, foldId, tier, topic, summary, range: { start, end, seqs }, auto? }` | 先校验 `sessionId` 和 `foldId` 是字符串、会话在索引里。只存 `topic`（≤60，脱敏）、`tier`、`at`。`summary` 不存储、不显示。`auto` 字段可能缺失 |
| 项目身份 | vendor 的 `project-scope.js` | §2.6 |
| 项目背景、存入记忆 | — | Phase 1 **隐藏** |

### 3.3 Phase 2（给 Mem0 补最小只读服务，另开 Mem0 仓库 PR）

#### 3.3.1 服务 `mem0Context`（由 Mem0 提供）

```js
// DSH-Mem0：index.js 中，在 lifecycle 与 maintenance 就绪后调用
ctx.provide('mem0Context', {
  version: 1,
  /** 仅 oss 后端且 projectPartitions !== false 时为 true。Platform / server 后端为 false。 */
  available(): boolean,
  /**
   * 只查缓存（ProjectResolver.peek），不跑 git。
   * 返回 { projectId, name, kind, aliases } | null（没有项目）| undefined（还没解析）。
   * name 与 composer chip 使用同一套规范化。
   */
  projectOf(target: { session?: object, sessionId?: string, cwd?: string }): object | null | undefined,
  /**
   * 该项目分区的摘要（L0），已过 redactSecrets 与 stripRecallDelimiters，去掉路径，截到 maxChars（默认 600，上限 1200）。
   * 摘要已过期（stale）、不存在或功能关闭时返回 null。
   */
  projectBackground(projectId: string, opts?: { maxChars?: number }): { text: string, items: number, updatedAt: string } | null,
  /** Mem0 是否在监听 slate/milestone-accepted，并会写入项目分区。 */
  accepts(): { milestone: boolean },
})
```

约束（Mem0 实现方负责）：

- 全部方法同步返回，不抛错。
- 不做 I/O：`projectBackground` 从内存里已加载的维护状态读取。若 `maintenance-state` 目前是读盘实现，Mem0 需要在启动和每次写入时同步刷新一份内存镜像。
- 不返回路径、remote URL 或任何凭据。
- 只在 `available() === true` 时返回非空项目和摘要。

#### 3.3.2 事件 `slate/milestone-accepted`（由 Slate 发出，Mem0 选择性监听）

```js
ctx.emit('slate/milestone-accepted', {
  version: 1,
  sessionId: 'ses_…',
  projectId: 'p…',                     // 来自 mem0Context.projectOf，保证与 Mem0 分区一致
  title: '≤80 字',                     // 会话标题
  summary: '≤400 字',                  // 进展一句 + 证据摘要，经 Slate 脱敏，不含路径
  evidence: [{ kind: 'shell', command: '≤120（已脱敏）', exitCode: 0, counts: { passed: 55, total: 55 } }], // ≤3 条
  at: 'ISO',
})
```

- Mem0 写入项目分区，metadata 为 `{ source: 'dsh', via: 'dsh-slate', session: sessionId }`，与 interop §4 的 `source: "dsh"` 口径一致，巡检可以清理这类记忆。
- Mem0 是否经过 LLM 抽取由 Mem0 决定；建议原样写入，不做抽取。
- Mem0 配置键建议为 `captureSlateMilestones`。只有用户在 Slate 里点击才会触发，所以建议默认开启；最终由 Mem0 主控确认。
- Slate 只在 `mem0Context.accepts().milestone === true` 时显示「存入记忆」，避免发出没人接收的事件。
- 发出事件后，界面显示「已存入」2.5 秒。这只表示事件已发出；写入是否成功由 Mem0 的 Dock 和球体反馈。

### 3.4 静默降级矩阵

| 环境 | 水位 | 阶段里程碑 | 项目背景 | 存入记忆 | 项目身份与显示名 |
|---|---|---|---|---|---|
| 只装 Slate | 隐藏 | 无 | 隐藏 | 隐藏 | 内置规则 |
| Strata 早于 0.4.1，或 `strataBudget.version ≠ 1` | 隐藏 | 无（没有事件） | — | — | — |
| Strata 已装，但会话不在本进程内存中 | 该行隐藏 | 照常 | — | — | — |
| 当前会话（自己那一行） | 不显示 | 照常 | — | — | — |
| Mem0 未装，或为没有 `mem0Context` 的旧版 | — | — | 隐藏 | 隐藏 | 内置规则 |
| Mem0 为 Platform / server 后端（`available() = false`） | — | — | 隐藏 | 隐藏 | 内置规则 |
| Mem0 oss，`projectPartitions: false` | — | — | 隐藏 | 隐藏 | 内置规则 |
| Mem0 oss 且分区开启（Phase 2） | — | — | 有摘要时显示 | `accepts().milestone` 为真时显示 | 优先用 `projectOf` |
| 服务调用抛错，或返回值形状不对 | 按「不存在」 | — | 按「不存在」 | 按「不存在」 | 内置规则 |

### 3.5 `diagnosis-format-1` 只读状态块：放到 Phase 2 之后，0.2.0 不做

理由：

1. 这个块是给「诊断会话」读的事实块（Mem0 的「让 DSH 诊断」）。Mem0 读其他插件状态块的诊断 v3 目前还在本地分支 `claude/diagnose-v3-…` 上，Mem0 main 里还没有读 `dshDiagnosis*` 的代码，现在接入没有消费方。
2. Slate 没有后端、模型调用或网络，失败面很小：冷日志解码失败、锁超时、git 超时。这些写进本地日志就足够排查。
3. 一旦接入就要原样拷贝 `diagnose-report.js`（带 sha256），并跑 `test/fixtures/diagnosis-format-1.json` 共用契约测试，持续维护成本不低。

保留的方案（M7，可选，在 Mem0 诊断 v3 合入 main 之后再做）：

- 服务名 `dshDiagnosisSlate`，`statusBlock({ lang, sessionId })`，不抛错，没有可说的时候返回 `null`。
- `x.` 字段只放计数、比例、时间和单个词：`x.refresh_s`、`x.sessions`、`x.cold_history`（yes/no）、`x.cold_errors`、`x.last_reconcile_at`、`x.lock_timeouts`、`x.strata`（yes/no）、`x.mem0_context`（yes/no）。
- 不含会话文本、命令或路径。
- Slate 不消费别人的诊断块。

### 3.6 分工与待对方确认

| 事项 | Slate | Strata | Mem0 |
|---|---|---|---|
| Phase 1 消费 `strataBudget` 与 `fold-landed` | 实现 | 不改 | — |
| vendor `project-scope.js` | 拷贝，写入来源提交号与 sha256 | — | 文件有变更时通知 Slate 主控 |
| `mem0Context` v1 | 消费 | — | 实现（Mem0 仓库独立 PR） |
| `slate/milestone-accepted` | 发出 | — | 监听并写入（配置键 `captureSlateMilestones`） |
| 联合测试 T1–T10 | 牵头 | 提供测试 profile 配置 | 提供 mock 后端与测试 user id |
| 待 Mem0 确认 | — | — | ① `projectBackground` 的内存镜像方案；② `captureSlateMilestones` 默认值；③ 写入时是否做抽取 |

---

## 4. 详细 UI 规范

### 4.1 全局视觉约束

- 颜色只用宿主 token：`--dsw-alias-label-{primary,secondary,tertiary,dimmed}`、`--dsw-alias-border-l{1,2,3}`、`--dsw-alias-bg-layer-{1,2,3}`、`--dsw-alias-state-error-primary`、`--dsw-alias-state-warn-primary`。字体用 `--dsw-font-family`。这些是 DSH 0.2.2-rc.5 实际定义的变量名，与 DSH-Strata、DSH-Mem0 一致（早先草稿写的 `-state-error`、`-state-warning`、`-label-quaternary` 在宿主中不存在）。`verify` 校验样式里引用的每个 `--dsw-*` 都在宿主变量清单 `scripts/host-css-vars.json` 中。
- 不使用绿色。主体不使用任何蓝色。`#7dd3fc` 和 `#38bdf8` **只能**出现在 `.slate-glyph.is-success` 选择器里。
- 红色只用于 `error` / `failing` 和 ≥75% 的水位；黄色（warning）只用于 `approval` / `question` / `interrupted` 和 ≥65% 的水位。
- 状态必须同时有文字或图形，不能只靠颜色区分。
- 字号：会话标题 14px；第 2 行、时间、辅助信息 12px；Dock 11px（与 Strata 相同）。
- 首次打开时请求一次 420px 栏宽。之后不覆盖用户的拖动，也没有宽度设置项。
- 全局禁止 `word-break: break-all`。长词用 `overflow-wrap: anywhere` 加单行省略。
- 支持 `prefers-reduced-motion`：关闭所有动效，颜色语义不变。

### 4.2 右侧栏「项目」Tab

注册：`sidebarRightTabs.register({ id: 'dsh-slate', kind: 'dsh-slate', title: '项目' / 'Projects', keepMounted: true })`，Tab 图标用 18px S1 单色 glyph。

**头部（固定一行，高 32px）**

```
[ 当前项目 | 全部 ]                         更新于 刚刚  ⟳
```

- 分段按钮的选择记在 `localStorage('dsh-slate:view')`。
- 「更新于」显示快照 `reconciledAt` 与最近一次事件时间中较新的那个：小于 60 秒显示「刚刚」/ `just now`，然后是 `N 分钟前` / `N min ago`，超过 1 小时显示 `HH:mm`，跨天显示 `MM-DD`。文本每 30 秒刷新一次。
- 刷新图标：请求进行中时旋转，`aria-busy="true"`。不弹 toast；失败时「更新于」那一行改成 `刷新失败`（error 色），3 秒后恢复。

**`当前项目`**：由侧栏所在会话（`sidebarRight.mounted`）的工作目录得出 `projectId`。从上到下四段：

1. **锁定目标**（一行）
   - 有目标时显示目标文本，单行省略；点击进入行内编辑：`Enter` 保存，`Esc` 取消；`⋯` 展开验收标准（多行编辑，最多 10 条）。
   - 没有目标时显示 tertiary 占位「设定目标」/ `Set a goal`。
   - 处于未归属项目时整段隐藏。
   - 保存失败时就地显示错误，不先显示成功状态再回滚。
2. **需介入**
   - 列出本项目内状态属于需介入的会话。每行左侧有 2px 竖条，颜色按 §2.7.1。
   - 行格式与 §4.3 相同。没有内容时整段隐藏。
3. **会话列表**
   - 本项目中**不在需介入里**的会话（不重复列出），排序为 `running` → `done` → `idle`，组内按最近活动倒序。
   - 默认显示 30 行，多出部分折叠为「显示更早的 N 个会话」。
4. **项目背景 (N)**
   - 只在 Phase 2 且 `projectBackground` 非空时出现。默认折叠为一行，N 是 `items`。
   - 展开后显示只读文本（≤600 字），末尾 tertiary 小字「来自 DSH-Mem0」。

**`全部`**

- 三个分组依次为 `需介入 (N)`、`运行中 (N)`、`近期完成 (N)`，各自可折叠，折叠状态记在 `localStorage`。空分组隐藏。
- 行格式与 §4.3 相同，第 1 行标题前加 tertiary 项目名前缀：`dsh-slate · 标题`。
- 三组全空时显示一行 tertiary 文字「没有进行中的会话」/ `Nothing running`。
- `idle` 会话不在 `全部` 中显示。

### 4.3 会话行（固定 2 行，高 54px ±1px）

```
第 1 行： [glyph] 标题………………………… 分支  68%  3 分钟前
第 2 行：        待审批：npm publish --access public
```

- **第 1 行**：
  - 状态 glyph：`running ◐`、`approval ◇`、`question ?`、`failing ✕`、`error !`、`interrupted ‖`、`done ✓`、`idle ·`；
  - 标题：14px，单行省略；
  - 分支：tertiary，等于 `main`、`master` 或处于 detached 状态时不显示。每个 cwd 每 60 秒最多跑一次 git，超时 1.5 秒；只给活跃会话和 24 小时内的会话查；
  - 水位：§4.6；
  - 相对时间：tertiary。
- **第 2 行**（12px，`label-secondary`，单行省略），按以下优先级取第一个有内容的项：
  1. `approval`：`待审批：<命令或工具名>`
  2. `error`：`报错：<message>`
  3. `failing`：`exit <code> · <命令简写>`
  4. `interrupted`：`上次运行未结束`
  5. 最近一条证据：有 `counts` 时显示 `55/55 PASS · npm test`，否则 `exit 0 · npm test`
  6. todo：`todo 3/5 · <当前项>`
  7. 进展一句
  8. 最近一条阶段里程碑：`阶段：<topic>`
  9. 以上都没有时显示 tertiary 的 `—`。这是行内空值，不属于降级占位。
- 命令简写用 `compactCommandTitle(cmd, 48)`。
- 点击整行展开详情（§4.4），同一时刻只展开一行；`Enter` / `Space` 也可以展开，并设置 `aria-expanded`。
- 悬停时右端出现 `⋯` 溢出菜单（§4.7）。键盘聚焦时同样出现。

### 4.4 展开详情

展开区位于行下方，最大高度 320px，超出部分滚动。内容通过 RPC `getSessionDetail` 按需拉取，按以下顺序排列，没有内容的小节隐藏：

1. **证据**（界面小节标题为「验证记录」/ `Checks`；「证据」只是本 SPEC 的内部术语，不出现在界面上）：最多 5 条，每条一行：`✕ exit 1 · npm test · 14:02`，后面带「查看输出」。输出用灰阶等宽字体显示在限高 240px 的滚动块里，提供「复制」和「收起」。
2. **文件改动**：`改动 4 个文件 +120 −8`，下面列出最多 5 个相对路径。
3. **待办**：todo 列表最多 8 项，用文字标出状态，不画进度条。
4. **阶段**：最多 3 条 Strata 折叠 topic。
5. **操作行**：
   - `打开会话`，始终显示；
   - `新建会话修复`，仅当状态为 `failing` 或 `error`，且协议为 `http:`、`https:`、`dsh-app:` 之一，且宿主有 `typertGateway`；
   - `派发到此会话…`，仅当会话为 `idle` 或 `done`：弹出行内输入框，用户写一句任务后投递。

### 4.5 悬停冻结规则

- 列表容器（`当前项目` 或 `全部` 的滚动区）在 `pointerenter`，或内部任一元素获得焦点时进入冻结：新快照先进缓冲区，不触发重渲染或重排，展开状态和菜单保持不变。
- `pointerleave` 且失去焦点后 150ms 应用最新快照。
- 行内编辑期间（目标输入框获得焦点）同样冻结。
- 「更新于」文本和刷新按钮不受冻结影响。
- Dock 悬停卡有自己独立的冻结（§4.8），两者互不影响：侧栏冻结时，Dock 照常更新。

### 4.6 Strata 水位显示

- 只对其他会话显示，当前会话那一行不显示。
- `ratio < 0.65` 不显示；`≥ 0.65` 显示纯数字 `68%`（warning 色）；`≥ 0.75` 显示纯数字（error 色）。数字为 `Math.round(ratio * 100)`，判定阈值用 `ratio` 本身。
- 不画进度条，不写 `tight` / `critical` / `紧` / `危`。
- 显示的是最近一次采样（轮次结束或对账时）。Strata 之后整理了上下文、下一次采样低于阈值时，数字随之变化或消失。
- `title` 与 `aria-label` 写「上下文已用 {n}%（{时间}读取）」/ `Context {n}% (read {time})`，时间是采样时刻（快照字段 `ratioAt`），格式同 §4.2「更新于」（刚刚 / N 分钟前 / HH:mm / MM-DD），明确这不是实时值。
- 设置项 `showContextLevel` 关闭，或没有 Strata 时完全不渲染。

### 4.7 「存入记忆」入口

- 只放在 `done` 会话行的 `⋯` 溢出菜单里，是唯一入口。菜单项顺序：`打开会话`，然后 `存入记忆`。
- 显示条件（全部满足）：Phase 2；`mem0Context.available()` 为真；`accepts().milestone` 为真；`offerSaveToMemory` 开启；会话已归入某个真实项目（不是未归属项目）。
- 点击后调 RPC `saveMilestone`，菜单项变为「已存入」2.5 秒。同一会话的同一个 `doneAt` 只能存一次，再次打开菜单时该项显示为禁用的「已存入」。

### 4.8 Composer Dock（`conversation.composer.dock`，`order: 0`）

注册：`slots.register({ name: 'conversation.composer.dock', id: 'dsh-slate-status', order: 0, locale: 'dsh-slate.dock' }, (props) => <SlateDock sessionId={props?.sessionId} />)`。它排在 Mem0（`-1`）和 Strata（`-0.5`）之后。

**外观**：照抄 `.strata-dock` 的规则并改名为 `.slate-dock`：

```css
.slate-dock { display:inline-flex; align-items:center; gap:5px; border:0; background:transparent;
  color:var(--dsw-alias-label-tertiary); font:inherit; font-size:11px; line-height:1.5;
  padding:0 2px; cursor:pointer; white-space:nowrap; max-width:100% }
.slate-dock:hover { color:var(--dsw-alias-label-secondary) }
.slate-glyph { width:18px; height:18px; color:currentColor }
html[data-theme=dark] .slate-glyph.is-success { color:#7dd3fc; filter:drop-shadow(0 0 2px color-mix(in srgb,#7dd3fc 65%,transparent)) }
html:not([data-theme=dark]) .slate-glyph.is-success { color:#38bdf8 }
```

主题选择器沿用 Mem0 / Strata 的实际写法，以实现时核对到的为准。

**统计范围**：全部项目中**除当前会话以外**的会话。

**短句**：只显示优先级最高的一项，格式「数字 + 词」：

| 条件（按优先级） | 中文 | English |
|---|---|---|
| 有 `error` | `{n} 报错` | `{n} error` / `{n} errors` |
| 有 `approval` | `{n} 待审批` | `{n} to approve` |
| 有 `question` | `{n} 待回答` | `{n} to answer` |
| 有 `failing` | `{n} 未通过` | `{n} failing` |
| 有 `interrupted` | `{n} 中断` | `{n} stopped` |
| 有 `running` | `{n} 运行` | `{n} running` |
| 以上都没有 | `待命` | `Ready` |
| 快照连续 2 次取失败 | `状态不可用` | `Unavailable` |

字数约束：

- 用 Strata 的 `cjk()` 计数（`[\u3000-\u9fff\uff00-\uffef]`），中文 ≤ 12；同时按「汉字计 1、其他字符计 0.5」计总宽度，也 ≤ 12；
- 英文短句 ≤ 16 个字符；
- 短句里不出现产品名。

**完整句与 8 秒驻留**：

- 触发条件：
  - 某个需介入类别的数量增加；
  - 出现了优先级更高的类别；
  - 非当前会话从 `running` 变为 `done`。
- 数量减少或状态解除时，只静默更新短句，不触发驻留。
- 完整句可以带产品名，标题截到 16 字：

  | 情况 | 中文 | English |
  |---|---|---|
  | 报错 | `Slate · <标题> 报错了` | `Slate · <title> hit an error` |
  | 待审批 | `Slate · <标题> 等你审批` | `Slate · <title> needs approval` |
  | 未通过 | `Slate · <标题> 测试未通过` | `Slate · <title> is failing` |
  | 完成 | `Slate · <标题> 已完成` | `Slate · <title> is done` |
  | 多项 | `Slate · {n} 个会话需要你` | `Slate · {n} sessions need you` |

- 默认（`dockDetails = false`）是极简收起态：底部栏平时只有短句；有新情况时显示完整句 8 秒，然后回到短句，这条提示同时收进悬停卡的「最近」列表。与 Mem0、Strata 当前版本的行为一致。
- 驻留 8 秒后回到短句。悬停或聚焦时暂停计时，离开后继续剩余时间（与 Strata 的 `startDwell`、`pauseDwell`、`resumeDwell` 语义相同）。
- 驻留期间又有新的触发时，取优先级更高的一项并重新计时 8 秒。
- `dockDetails = true` 时始终显示完整句（最近一次的触发；没有触发时显示短句对应的完整描述）。

**冰蓝闪动**：

- 只在「非当前会话 `running → done`」这一实时转变发生时触发，且第一次看到该事件距事件发生不超过 15 秒。
- glyph 加上 `.is-success` 并持续 8 秒，与驻留同步；减少动效模式下只变色、不做动画。
- 对账轮询、重连、初次加载、需介入状态的变化都**不**触发闪动。

**运行中动效**：有会话在 `running` 时，glyph 右侧脉搏节点的透明度在 0.4 和 1 之间以 2.4 秒周期往复；减少动效模式下保持静止。

**悬停卡**：

- 尺寸与样式：最小宽度 240px，最大 `min(380px, 90vw)`；样式照抄 `.strata-dock-card`；向上弹出，底部留 8px 透明桥接区，保证鼠标能移进卡片。
- 结构：
  1. 标题 `Slate · 会话` / `Slate · Sessions`；
  2. 完整句；
  3. 最近：本窗口最近的提示，最多 5 条，最新在前，每行 `HH:mm <完整句去掉「Slate · 」前缀>`（例如 `14:02 排查旧版单帧解压截断问题 测试未通过`，标题同样截到 16 字），点击跳转到对应会话。规则照抄 Strata 的 `pushRecent`：
     - 每次驻留触发都写入一条；驻留期间被更高优先级替换掉的提示也保留在列表里；
     - 只存在 Client 模块级内存（Dock 不按会话区分，所以全窗口共用一份），页面重载或 DSH 重启后清空，不落盘；
     - 不触发驻留的变化不写入：首次加载、重连时看到的早于 15 秒的事件（§2.7.3 第 5 条），以及数量减少、状态解除；
     - 列表为空时整块隐藏，不显示占位；
     - 上下各有一条 `border-l1` 细分隔线，样式照抄 `.strata-dock-card-recent`。
  4. 需介入：最多 5 行，每行 `<状态词> · <项目名> · <标题>`，点击跳转到该会话（FR-12）；
  5. 一行汇总：`运行中 {n} · 近期完成 {n}`；
  6. 底部行：`打开面板`（`sidebarRight.openTabIn(currentSessionId, 'dsh-slate')`）和 `设置`（打开插件设置页，导航方式与 Strata 的 `openSettings` 相同）。
- 悬停卡打开时冻结卡片内容，离开后应用最新数据。

**其他行为**：点击 Dock 本体等同于「打开面板」。`dockEnabled = false` 时不渲染。

### 4.9 设置页（`plugins.bundle.config`）

#### 4.9.1 形态

- 照抄 Strata 设置页：`.slate-page` 最大宽度 820px，卡片圆角 12px，由分段按钮、开关和灰色说明组成。
- 页首只有两行文字，与 Strata 的 `strata-title` / `strata-sub` 相同：
  - 标题 `Slate`；
  - 一行灰色说明，zh「监控本机各工作区的会话状态与验证记录，按项目归并。」，en `Watches session status and checks across your workspaces, grouped by project.`。
  - 页首不放图标、插图或分隔大标题区。插件列表本身已显示图标。
- 没有 hero 区，没有渐变和图标；不显示内部键名、版本号和侧栏宽度。
- 页底操作行与 Strata 相同：
  - `保存` / `Save`：主按钮，没有改动时禁用，保存中显示 `保存中…`；
  - `恢复默认` / `Restore defaults`：次按钮，第一次点击变为 `确定恢复全部默认设置？`，再点一次才执行，失焦后复原；
  - 结果就地显示在按钮旁：`已保存` / `已恢复默认` / `保存失败，请刷新页面后重试`。
- 改动不会自动保存：点「保存」后才写入；写入后不用重启就生效（§4.9.3）。
- 注册方式：`ctx.inject(['configForms'], child => child.slots.inject('plugins.bundle.config', () => child.slots.register({ name: 'plugins.bundle.config', key: '@lightcheng/dsh-slate', locale: 'dsh-slate.settings' }, …)))`，表单条目 id 为 `dsh-slate`（即 patch 行 id）。
- 保存方式沿用 Strata：`form.mutate(ops, snapshot.revision)`；与默认值相同的字段发 `unset`，其余发 `set`。有外部改动且本地没有编辑时，跟随快照更新。

#### 4.9.2 字段

| 卡片 | 控件 | 文案（zh / en） | 键 | 取值 | 默认 |
|---|---|---|---|---|---|
| 刷新 | 分段按钮 | 刷新频率 / Refresh | `refreshSeconds` | `10` `30` `60` `300` `0`，显示为 `10 秒 / 30 秒 / 60 秒 / 5 分钟 / 手动` | `60` |
| 刷新 | 说明 | 审批、报错、轮次结束会立即更新；这里只决定多久核对一次全部会话。窗口不在前台时暂停。不调用模型，不占对话 Token。 | — | — | — |
| 刷新 | 分段按钮 | 近期完成保留 / Keep done for | `recentDoneHours` | `2` `24` `72`，显示为 `2 小时 / 24 小时 / 3 天` | `24` |
| 底部栏 | 开关 | 在底部栏显示 / Show in status bar | `dockEnabled` | bool | `true` |
| 底部栏 | 开关 | 底部栏显示详情 / Show details in the status bar | `dockDetails` | bool | `false` |
| 底部栏 | 说明（`dockDetails` 开关下方，与 Strata、Mem0 逐字相同） | zh：打开后底部栏一直显示完整详情；关闭时只显示简短状态，新提示会先停留 8 秒，再收进悬停时的浮窗。只影响显示。立即生效。<br>en（同 Strata）：On: the status bar always shows the full details. Off: it shows a short status, and a new notice stays for 8 seconds before moving into the hover card. Display only. Applies immediately. | — | — | — |
| 联动 | 开关（检测到 `strataBudget` 才显示） | 显示上下文用量（DSH-Strata） | `showContextLevel` | bool | `true` |
| 联动 | 开关（检测到 `mem0Context` 才显示） | 显示项目背景（DSH-Mem0） | `showProjectBackground` | bool | `true` |
| 联动 | 开关（`accepts().milestone` 为真才显示） | 允许把完成的会话存入记忆 | `offerSaveToMemory` | bool | `true` |
| 联动 | 灰字（对应服务都不存在时） | `未检测到 DSH-Strata` / `未检测到 DSH-Mem0 的项目背景服务` | — | — | — |
| 旧版记录（有 v1/v2 旧文件才显示） | 列表 + 按钮 | `<文件夹名> · {n} 项任务 · {m} 个问题` + `复制为 Markdown` | — | — | — |

这里的「0 Token」说明是全插件唯一一处提及。

#### 4.9.3 `cordis.patch.yml`

```yaml
- insert:
    - id: dsh-slate
      name: '@lightcheng/dsh-slate'
      config:
        refreshSeconds: 60
        recentDoneHours: 24
        dockEnabled: true
        dockDetails: false
        showContextLevel: true
        showProjectBackground: true
        offerSaveToMemory: true
```

- Config schema 放在 `lib/config.js`，用 schemastery 定义。`index.js` 动态导入它；导入失败时回退到默认值，插件照常加载（与 Strata `gate.js:11-15` 相同）。
- 热生效：Host 监听 `loader/volatile-update` 后重新读取 `config`（用 `unwrapConfig` 处理 volatile 引用），重排定时器，并把 `settings` 写进下一份快照。Client 不读 `configForms`，Dock 和侧栏只从快照取设置。期望保存后 1 秒内生效，不用重启。
- P16 实测：`configEditor.edit()`（设置页保存走同一服务）后，本插件收到 `loader/volatile-update`（`paths = [[]]`），新值已写入 profile；但函数式插件的 `config` 对象未见新值。M4 照抄 Strata 的写法（class + `static Config` + `.volatile()`，回调里重读 `config`），并加实机断言；验证不过就在保存后显示「重启 DSH 后生效」。

### 4.10 图标（S1 · 刻度轨道）

- **64×64 卡片图标**（`plugin/icon.svg`，并导出 `icon.png` 与 `assets/icon-{light,dark}.png`）：
  - 底卡为冰白渐变 `#ffffff → #dbeafe`，圆角与 Mem0、Strata 一致；
  - 图形为深石板墨色渐变 `#0f172a → #1e3a5f`；
  - 构图：三条透明度递增的横向轨道，加一个右侧脉搏节点。
- **18px Dock 与 Tab glyph**（单色，`fill="currentColor"`）：

```svg
<svg viewBox="0 0 32 32" fill="currentColor" aria-hidden="true">
  <rect x="5" y="7"    width="22" height="3.2" rx="1.6" opacity="0.34"/>
  <rect x="5" y="14.4" width="14" height="3.2" rx="1.6" opacity="0.72"/>
  <circle class="slate-pulse" cx="24.5" cy="16" r="2.4"/>
  <rect x="5" y="21.8" width="18" height="3.2" rx="1.6"/>
</svg>
```

- 64×64 卡片图标的定稿几何（与 Mem0、Strata 同一底卡与墨色渐变，`rx="15"`）：

```svg
<svg viewBox="0 0 64 64" xmlns="http://www.w3.org/2000/svg">
  <defs>
    <linearGradient id="bg" x1="6" y1="2" x2="58" y2="62" gradientUnits="userSpaceOnUse">
      <stop offset="0" stop-color="#ffffff"/><stop offset="1" stop-color="#dbeafe"/>
    </linearGradient>
    <linearGradient id="ink" x1="12" y1="10" x2="52" y2="54" gradientUnits="userSpaceOnUse">
      <stop offset="0" stop-color="#0f172a"/><stop offset="1" stop-color="#1e3a5f"/>
    </linearGradient>
  </defs>
  <rect x="2" y="2" width="60" height="60" rx="15" fill="url(#bg)"/>
  <g fill="url(#ink)">
    <rect x="14" y="16"   width="36" height="5.6" rx="2.8" opacity="0.30"/>
    <rect x="14" y="29.2" width="24" height="5.6" rx="2.8" opacity="0.65"/>
    <circle cx="46.5" cy="32" r="3.4"/>
    <rect x="14" y="42.4" width="30" height="5.6" rx="2.8"/>
  </g>
</svg>
```

- 以上两段 SVG 即定稿几何，不再引用任何外部原型文件。`assets/tab-icon-{light,dark}.png` 由 18px glyph 生成。
- `package.json` 的 `files` 加入 `icon.svg`，`exports["./icon"]` 保持指向 PNG。

### 4.11 双语文案硬约束

1. 中英词典键集 100% 一致，占位符一致，由 `verify.mjs` 校验。
2. 语言探测顺序沿用：`localStorage('dsh-slate:locale')` → `ctx.locale` → `<html lang>` → `navigator.language` → `zh`。侧栏不再放语言切换按钮，跟随宿主语言。
3. 只用白话状态词，不出现实现术语：`状态机`、`对账`、`投影`、`快照`、`指纹`、`证据`、`Token`（设置页那一处说明除外）、`SSE`、`RPC`。证据一律称「验证记录」/ `Checks`。
4. 短句中的数字放在前面（`2 运行`），不加句号。
5. 英文单复数：`1 error` / `2 errors`。
6. 主体界面不出现产品名「Slate」，只用于 Dock 完整句和悬停卡标题。
7. 时间格式统一使用 §4.2 头部的规则。

### 4.12 反模式清单（防回归门禁）

静态门禁由 `scripts/verify.mjs` 扫描 `index.js`、`src/`、`lib/`、`locale/` 和构建产物；运行时门禁由 `test:ui-stress` 执行。

| 编号 | 禁止项 | 检测方式 |
|---|---|---|
| X1 | 出现 `project_progress_report` / `project_progress_get` 字样 | 静态 |
| X2 | 调用 `tools.register`、`systemPrompt`、`system-prompt/assemble`、`agent.followup` | 静态 |
| X3 | `session/prompt` 出现在 `src/dispatch.js` 以外的文件 | 静态 |
| X4 | 界面文案含 `0 Token`、`零 Token`、`Token`（设置页说明键除外）、`tight`、`critical`、`紧`、`危`、`自动状态机`、`本日省`、`已省`、`倒计时` | 静态（词典）+ 运行时（DOM 文本） |
| X5 | `#7dd3fc` / `#38bdf8` 出现在 `.slate-glyph.is-success` 以外；任何其他蓝色、绿色色值 | 静态（CSS）+ 运行时（computed color 扫描主体） |
| X6 | `word-break: break-all` | 静态 + 运行时 |
| X7 | 进度条：`<progress>`、`role="progressbar"`、宽度按百分比变化的条形元素 | 静态 + 运行时 |
| X8 | 注册左侧导航或独立大页，或使用 `conversation.message*` / 会话头部插槽 | 静态 |
| X9 | 「标为已看」类按钮 | 词典键扫描 |
| X10 | Dock 有边框或背景色、加粗产品名、彩色图标块；短句含 `Slate`；中文超过 12 汉字宽、英文超过 16 字符 | 运行时 + 单元测试 |
| X11 | 设置页有 hero、渐变、页首图标、显示内部键名或版本号、有宽度设置 | 运行时 |
| X12 | Strata 或 Mem0 不存在时出现 `—` / `0%` / `未安装` 占位（设置页那一行灰字除外） | 运行时（降级用例） |
| X13 | 当前会话那一行显示上下文 % | 运行时 |
| X14 | 悬停期间列表 DOM 发生变化 | 运行时 |
| X15 | 会话行不是 2 行，或行高超出 54±1px | 运行时 |

---

## 5. 通信、安全与性能约束

### 5.1 认证通道

- RPC 地址为 `POST api/dsh-slate/rpc`，SSE 地址为 `GET api/dsh-slate/events?clientId=<uuid>`。两者都通过 `ctx.connection.fetch.register` 注册，复用宿主 `/api` 的 `BrowserAuth`、Host / Origin 防护和 `owner` Peer 校验；未认证请求返回 401。
- Client 一律用相对路径，同时兼容 `/` 和 `/dsh/` 反向代理子路径（反代时 `dsh web` 需要带 `--trusted-host`）。
- 识别为在线宿主的协议：`http:`、`https:`、`dsh-app:`。
- SSE 正常时前端不轮询；断线时按 `3s → 6s → 12s` 退避，轮询 `getSnapshot`；页面隐藏时暂停轮询。
- **一个 Client 窗口只建一条 SSE**：Dock 和侧栏共用模块级 store。
- 每个 RPC 处理都会校验：`sessionId` 必须在索引中且未被过滤；`projectId` 必须在索引中。客户端不能传路径。
- **受控例外 `resolveProject`**：侧栏挂在空白草稿上时，该会话按 §2.5.3 不进索引，`当前项目` 无从得出。`resolveProject` 只接受**本进程 `ctx.sessions` 里的活跃会话**；subagent、机器维护会话、已归档和不存在的 id 一律返回 `slate/session-not-found`；只返回 `{ projectId, name, kind }`，不返回路径和会话内容。解析出的项目以 0 会话留在快照里（≤ 32 个，30 分钟），以便设定目标。

### 5.2 RPC 端点

| 端点 | 入参 | 返回 | 说明 |
|---|---|---|---|
| `getSnapshot` | `{}` | Snapshot | 轮询兜底 |
| `getSessionDetail` | `{ sessionId }` | `{ evidence[], changes?, todo?, folds[], lastReply? }` | 展开详情 |
| `getEvidenceOutput` | `{ sessionId, evidenceId }` | `{ content, bytes, truncated }` | 先查内存环形缓冲，再从冷日志定位 `callId` 对应的 `tool/result`。≤ 64 KiB，脱敏；日志超出 §2.5.4 上限时返回 `slate/output-unavailable`。宿主单条 bash 结果上限约 49 KB，64 KiB 是防御性上限 |
| `resolveProject` | `{ sessionId }` | `{ projectId, name, kind }` | 受控例外（§5.1）：只解析本进程的活跃会话，供挂在空白草稿上的侧栏定位 `当前项目` |
| `refresh` | `{ clientId }` | `{ accepted }` | 每个 Client 3 秒内最多一次 |
| `presence` | `{ clientId, visible }` | `{}` | 驱动定时对账的暂停与恢复 |
| `setGoal` | `{ projectId, text, criteria? }` | Snapshot 片段 | 加锁写入 v3 状态 |
| `clearGoal` | `{ projectId }` | 同上 | — |
| `dispatchFix` | `{ sessionId, evidenceId? }` | `{ sessionId }` | 在同一工作区新建会话（优先传 `workspaceId`，没有再传 `cwd`，两者互斥），投递修复提示词 |
| `dispatchSession` | `{ projectId, brief, targetSessionId? }` | `{ sessionId, reused }` | 投递到新会话，或投递到同项目内未归档的 `idle` / `done` 会话。`brief` ≤ 2000 字 |
| `saveMilestone` | `{ sessionId }` | `{ emitted }` | Phase 2；对 `(sessionId, doneAt)` 幂等 |
| `listLegacy` | `{}` | `[{ key, folder, tasks, issues }]` | 设置页「旧版记录」 |
| `exportLegacy` | `{ key }` | `{ markdown }` | `key` 必须是 `listLegacy` 返回过的值 |

错误统一返回 `{ ok: false, error: { code: 'slate/…', message } }`，`message` 走 i18n。本地 0.2 的旧端点（`getState`、`updateGoal`、`createTask` 等）全部删除；调用时返回 `slate/unknown-endpoint`。

### 5.3 快照 schema（SSE 事件 `snapshot`）

```jsonc
{
  "v": 3, "revision": 1287, "reconciledAt": "ISO", "eventAt": "ISO",
  "settings": { "refreshSeconds": 60, "recentDoneHours": 24, "dockEnabled": true, "dockDetails": false,
                "showContextLevel": true, "showProjectBackground": true, "offerSaveToMemory": true },
  "capabilities": { "strata": true, "mem0Context": false, "mem0Milestone": false, "coldHistory": true, "dispatch": true },
  "projects": [{ "projectId": "p…", "name": "dsh-slate", "kind": "git",
                 "goal": { "text": "…", "criteria": ["…"] } , "background": null,
                 "counts": { "attention": 1, "running": 2, "done": 3 } }],
  "sessions": [{ "id": "ses_…", "projectId": "p…", "title": "…", "branch": "feat/x",
                 "state": "approval", "stateAt": "ISO", "lastActivityAt": "ISO", "live": true,
                 "line2": { "kind": "approval", "text": "npm publish --access public" },
                 "ratio": 0.68, "ratioAt": "ISO", "doneAt": null, "milestoneSaved": false }]
}
```

- 快照里不含任何绝对路径。`cwd` 只留在 Host 内存中。
- `ratio` 只在 ≥ 0.65 且设置开启、Strata 存在时出现；`ratioAt` 是它的采样时刻（§4.6）。
- 体积上限 64 KiB。超出时按以下顺序裁剪：先砍 `idle`，再砍超过 30 条的 `done`，最后截断各项目会话列表；同时置 `truncated: true`。
- 推送节流：同一 revision 不重复推送，250ms 内的多次变化合并为一次。另有 20s keepalive。

### 5.4 并发与锁

- v3 用户状态与 `known-projects.json` 写入时：进程内队列串行，加跨进程 `.lock` 文件锁（沿用：15 秒超时，按 pid 存活或 15 秒陈旧判定后驱逐），临时文件 `fsync` 后 `rename`，再 `fsync` 目录。
- `cache/sessions.json` 不加锁，原子写，后写者胜。读到坏文件就丢弃重建。
- 对账使用单飞锁；`refresh` 与定时器触发的对账合并成一次。
- `setGoal` 用 `revision` 做乐观校验。冲突时返回 `slate/conflict`，界面重新拉取后提示「已被其他窗口修改」。

### 5.5 内存与磁盘上限

| 项 | 上限 |
|---|---|
| SessionIndex | 2000 个会话，超出按最近活动淘汰 |
| `pendingCalls` | 200（沿用） |
| 每会话证据 / 阶段 / 改动路径 | 5 / 3 / 5 |
| 完整输出内存环形缓冲 | 20 条 × 64 KiB |
| 冷日志解码 LRU | 6 条，合计 ≤ 48 MiB |
| 单次尾部解码 | 解压 ≤ 8 MiB |
| 不解码阈值 | 压缩体 > 64 MiB |
| projcache 单文件 | ≤ 1 MiB |
| 帧索引缓存 | 2000 个文件 |
| 项目身份缓存 | 512 个 cwd，TTL 10 分钟，git 超时结果 60 秒 |
| git 调用 | 单次 2 秒（身份）/ 1.5 秒（分支），每 cwd 每 60 秒 ≤ 1 次 |
| 每个周期冷解码次数 | ≤ 20 |
| 快照 | ≤ 64 KiB |
| 性能预算 | 实时事件处理 < 0.2ms；200 会话、缓存命中时单次对账 Host CPU 中位数 ≤ 30ms；500 会话冷启动全量重建 ≤ 2s（异步让出，不阻塞会话） |

### 5.6 隐私与脱敏

- `src/redact.js` 的规则与 Mem0 `redactSecrets` 对齐，能原样拷贝就原样拷贝并注明来源。至少覆盖：`sk-…`、`ghp_…` / `github_pat_…`、`xox[abp]-…`、`AKIA…`、`Bearer …`、URL 里的 `user:pass@`、`--password=` / `--token=`、`*_KEY=` / `*_TOKEN=` / `*_SECRET=` 形式的环境变量赋值，以及 JWT。
- 脱敏发生在**写入内存之前**。命令、输出、进展一句、Strata topic、milestone 载荷都要经过。
- 路径处理：
  - 快照与 SSE 不含绝对路径；
  - 详情中的改动路径相对于项目根目录；
  - 必须显示路径时，home 目录用 `~` 代替（vendor 的 `displayPath`）。
- Strata 的 `summary`、Mem0 的摘要原文都不落盘；项目背景只存在于内存和快照中。
- 测试遵循隔离规则：临时 `DSH_HOME` 和 Profile；不碰 `~/.dsh` 下的 `desktop` / `web`；Mem0 使用测试 user id，不写、不删真实记忆；Magpie 凭据只通过临时进程环境传入。

---

## 6. 功能需求与验收标准

### 6.1 功能需求（FR）

| 编号 | 需求 |
|---|---|
| FR-01 | **0 Token 退役**：删除 §1.5 所列全部内容。Slate 不注册工具，不注入提示词或上下文，不调用模型（FR-13 的用户主动操作除外） |
| FR-02 | **实时轨**：按 §2.4.1 的白名单监听全局 `session/event`；本进程会话状态变化在 1 秒内进入快照 |
| FR-03 | **对账轨**：按 §2.4.2 / §2.4.3 周期对账，支持 `10s / 30s / 60s / 5 分钟 / 手动`，默认 60s；只在有可见订阅者时运行；刷新按钮立即对账 |
| FR-04 | **会话发现与冷读**：多源枚举、过滤（§2.5.3）、projcache 快路径、按帧结构增量解码多帧 zstd 尾部（§2.5.4），全部遵守 §5.5 上限 |
| FR-05 | **项目身份**：按 §2.6 归并（origin → `--git-common-dir` → realpath；home 与默认工作区归入未归属项目），显示名与 Mem0 chip 逐字一致 |
| FR-06 | **状态机**：实现 §2.7 的 8 个状态、优先级、迁移和防误报规则；`question` 已由 M0 探针确认实现（信号见 §2.4.1、§2.7.2） |
| FR-07 | **聚合快照**：按 §5.3 生成快照，并通过 SSE 和 RPC 下发 |
| FR-08 | **真实证据**：按 §2.8 提取 shell 证据（保留掩盖退出码识别与纯探测过滤）、todo、文件改动、Strata 阶段、进展一句 |
| FR-09 | **锁定目标**：按项目保存用户目标与验收标准（v3 状态，加锁原子写，revision 乐观校验）；任何自动来源都不能覆盖 |
| FR-10 | **0.1.2 迁移与旧记录**：按 §2.9.3 迁移目标；旧文件只读保留；设置页可导出旧记录 |
| FR-11 | **右侧栏 UI**：§4.2–§4.6 的信息架构、2 行会话行、展开详情、悬停冻结、水位显示 |
| FR-12 | **会话导航**：点击跳转用 `uiWorkspace.openSession(id)`，跳转后用 `openTabIn` 让侧栏在目标会话里保持打开；会话已删除或归档时就地提示，不跳转 |
| FR-13 | **派发与修复**：`dispatchFix` 和 `dispatchSession` 复用 `typertGateway` 的 `session/create` 与 `session/prompt`（`mode: 'queue'`）。提示词有长度上限、经过脱敏，不提及 Slate 工具；创建后跳转并保持侧栏 |
| FR-14 | **输出查看**：`getEvidenceOutput` 先查内存，再按需从日志读取；≤ 64 KiB；不接收客户端路径；跨会话的 `evidenceId` 一律拒绝 |
| FR-15 | **Composer Dock**：按 §4.8 实现短句、完整句、驻留、悬停卡、冰蓝闪动、运行动效和不可用态 |
| FR-16 | **设置页与热生效**：§4.9 的字段、`cordis.patch.yml` 默认值和 `loader/volatile-update` 热更新 |
| FR-17 | **通信**：§5.1 的鉴权、相对路径、`dsh-app:` 协议、单条 SSE、退避轮询、`presence` |
| FR-18 | **互操作**：Phase 1 按 §3.2 实现；Phase 2 按 §3.3 实现；任何环境都满足 §3.4 降级矩阵 |
| FR-19 | **双语**：§4.11 的约束与 §4.8 的文案表；`verify.mjs` 校验键集一致与短句字数 |
| FR-20 | **图标**：§4.10 的 S1 图标资产与 glyph |
| FR-21 | **防回归门禁**：§4.12 的 X1–X15 全部接入 `verify` 和 `test:ui-stress` |
| FR-22 | **文档**：同步根目录与 `plugin/` 下的 README（双语）、`docs/plugin-page.*`、`RELEASE.md`、`TESTING.md`、`HANDOFF.md`、`MARKETPLACE.md`、截图和 `screenshots.json`；删除所有工具相关描述 |

### 6.2 验收标准（AC）

| 编号 | 场景 | 通过标准 | 覆盖 |
|---|---|---|---|
| AC-01 | 0 Token | 隔离 DSH 中，同一会话在装与不装 Slate 时：组装后的系统提示词字节 SHA-256 相同；`tools` 列表相同；runtime context 段数相同；Slate 运行 10 分钟期间模型请求次数为 0 | FR-01 |
| AC-02 | 实时状态 | 真实会话依次经历运行、触发审批、批准、跑一条失败测试后结束轮次：侧栏依次显示 `running` → `approval` → `running` → `failing`，每次变化 ≤ 1 秒 | FR-02, FR-06 |
| AC-03 | 跨进程与冷会话 | 用 Headless `dsh` 在同一 `DSH_HOME` 下跑完一轮：Web 侧在一个对账周期内显示该会话为 `done`；强杀运行中的 Headless 进程后，≤ 2 分钟 + 一个对账周期内显示 `interrupted`（§2.7.2：冷读尾部有 `turn/start` 而无 `turn/end`，且最后一条事件早于 2 分钟；其他进程的会话没有可移植的存活信号） | FR-03, FR-04 |
| AC-04 | 节律与暂停 | 周期设为 10 秒并隐藏页面 60 秒：期间定时对账次数为 0，实时事件仍在更新内存；恢复可见后 ≤ 1 秒对账一次；手动模式下没有定时器 | FR-03 |
| AC-05 | 多帧 zstd | 用 ≥ 50 帧的日志夹具：结果与逐帧全量解码一致；追加一帧后只增量走新增部分（解码字节数可断言）；尾部截断或损坏时不崩溃，回退到最后一个完整帧；字节流中嵌入魔数巧合时不误切 | FR-04 |
| AC-06 | 过滤 | `[dsh-mem0:delegated review]` 会话、subagent 会话、空白草稿、已归档会话都不出现；runtime-context 快照不改变任何状态 | FR-04, FR-06 |
| AC-07 | 项目身份 | 同一仓库的两个 worktree 合并为一个项目；带 origin 的仓库显示名为小写 `dsh-slate`，并与 Mem0 chip 文本逐字相等；home 目录与 `default-workspace` 的会话进入「未归属项目」；vendor 文件 sha256 与 Mem0 源文件一致 | FR-05 |
| AC-08 | 防误报 | `llm/retry` 3 次后成功的会话不进入 `error`；用户中止进入 `idle`；`npm test \|\| true` 不产生 `failing`；`ls` 失败不产生证据；先失败后同一 runner 通过时为 `done` | FR-06, FR-08 |
| AC-09 | 锁定目标与并发 | 两个窗口同时 `setGoal`：只有一个成功，另一个返回 `slate/conflict` 且界面提示；重启后目标仍在；文件锁与原子写的并发单元测试 ≥ 50 次全部无丢失 | FR-09 |
| AC-10 | 0.1.2 升级 | 隔离环境安装 `0.1.2` tarball，生成带手工目标和任务的 v1 状态，然后原地安装 0.2.0：目标和验收标准迁移成功（`source: legacy`）；v1 文件 SHA-256 不变；设置页「旧版记录」能导出 Markdown 且不含绝对路径；本地 v2 文件可读、不崩溃 | FR-10 |
| AC-11 | 侧栏 UI | 浅色与深色、中文与英文、360 / 420 / 600px 宽度下：头部、四段、三态分组符合 §4.2；会话行为 2 行、54±1px；空分组隐藏；同一会话不会同时出现在需介入和会话列表 | FR-11 |
| AC-12 | 悬停冻结 | 悬停期间连续推送 5 份快照：列表 DOM 序列化不变；离开后 150ms 内应用最新一份；Dock 在此期间照常更新 | FR-11, FR-15 |
| AC-13 | 水位 | 其他会话 ratio 为 0.60 / 0.68 / 0.80 时：分别不显示、显示 `68%`（warning）、显示 `80%`（error）；当前会话那一行不显示；`title` / `aria-label` 为「上下文已用 {n}%（{时间}读取）」/ `Context {n}% (read {time})`；卸载 Strata 后无任何占位 | FR-11, FR-18 |
| AC-14 | 导航 | 点击会话行、需介入行、Dock 悬停卡条目，都能打开目标会话且侧栏保持在「项目」Tab；已归档会话就地提示，不跳到空主界面 | FR-12 |
| AC-15 | 派发与修复 | 点击 `failing` 会话的「新建会话修复」：真实创建新会话，提示词带失败命令与摘要（已脱敏），不含 `project_progress`；向一个 `idle` 会话派发后，它进入 `running` | FR-13 |
| AC-16 | 输出查看 | 内存命中与冷日志读取都能显示输出并复制；超过 64 KiB 时截断并标注（宿主单条 bash 结果上限约 49 KB，实机触发不到，由单元测试覆盖）；跨会话的 `evidenceId` 和伪造 id 都被拒绝 | FR-14 |
| AC-17 | Dock | 短句表全部用例符合 §4.8；字数单元测试全过；`dockDetails` 默认关闭，平时只显示短句；新增审批时驻留 8 秒，悬停时暂停，结束后该提示出现在悬停卡「最近」列表（最新在前、≤5 条、被替换的提示仍保留、重载后清空、旧事件不写入）；打开 `dockDetails` 后底部栏一直显示完整句；设置页说明与 Strata 逐字一致；`running → done` 闪冰蓝 8 秒；对账、重载、需介入变化都不闪；连续 2 次取不到快照时显示 `状态不可用` | FR-15 |
| AC-18 | 设置页 | 字段与默认值符合 §4.9.2；页首与操作行符合 §4.9.1；点「保存」后 ≤ 1 秒生效（定时器间隔可断言），不重启；与默认值相同的字段发 `unset`；没有 hero、内部键名和宽度项 | FR-16 |
| AC-19 | 通信 | `/dsh/` 子路径下 RPC 与 SSE 的 404 次数为 0；未认证请求返回 401；Desktop `dsh-app://app/` 下 SSE 和派发按钮可用；SSE 稳定 10 秒期间额外轮询为 0 次；一个窗口只有 1 条 SSE | FR-17 |
| AC-20 | 降级矩阵 | §3.4 每一行都有自动化用例：没有 `—` / `0%` 占位，浏览器错误为 0，Host 无未捕获异常 | FR-18 |
| AC-21 | 双语与门禁 | `npm run verify` 全绿：键集一致，X1–X15 全过 | FR-19, FR-21 |
| AC-22 | 性能 | 200 会话夹具下：实时事件处理 p99 < 1ms；单次对账 CPU 中位数 ≤ 30ms；500 会话冷启动 ≤ 2s；Host RSS 增量 ≤ 80 MiB；快照 ≤ 64 KiB | FR-03, FR-04, §5.5 |
| AC-23 | 打包与文档 | `npm run build && npm run verify && npm run test:ui-stress && npm pack --dry-run` 全绿；包中不含已删除文件；文档已同步；版本仍为 `0.2.0`；只做本地提交 | FR-20, FR-22 |

### 6.3 测试矩阵

#### 6.3.1 单元测试（`node --test`，零网络、零 DSH）

| 文件 | 覆盖 |
|---|---|
| `test/zero-token.test.mjs` | 用模拟 ctx 加载插件：`tools.register`、`systemPrompt.section` 和 `system-prompt/assemble` 的调用次数都为 0；无 `connection` 时什么都不挂载 |
| `test/coldlog.test.mjs` | 帧索引、可跳过帧、增量追加、尾部损坏、魔数巧合、8 MiB 上限、zstd 不可用时的降级 |
| `test/state-machine.test.mjs` | §2.7.2 每一行的迁移（含 `turn/end` 各 `reason.kind`、`question` 的进入与解除、pending 列表兜底），以及 §2.7.3 的 7 条防误报规则 |
| `test/identity.test.mjs` | origin、common-dir、cwd、home、默认工作区、alias 归并、显示名规范化；vendor sha256 |
| `test/observer.test.mjs` | 保留原有噪声过滤与掩盖用例，新增 `counts` 识别 |
| `test/legacy.test.mjs` | v1 和 v2 读取、目标优先级、旧文件不变、导出不含路径 |
| `test/store.test.mjs` | 锁、原子写、并发 ≥ 50 次、revision 冲突 |
| `test/rpc.test.mjs` | 端点表、参数校验、旧端点返回 `unknown-endpoint`、越权 id 被拒 |
| `test/dock.test.mjs` | 短句表、字数、驻留与暂停、「最近」列表（上限、顺序、替换保留、旧事件过滤）、`dockDetails` 两种模式、闪动条件、不可用态 |
| `test/interop.test.mjs` | `strataBudget` 缺失、版本不符或抛错；`fold-landed` 坏载荷；`mem0Context` 各种返回值 |
| `test/redact.test.mjs` | §5.6 全部模式 |
| `test/i18n.test.mjs` | 键集、占位符、禁用词 |

#### 6.3.2 UI 压测（`npm run test:ui-stress`，无头 Chromium，0 Token）

- 夹具：30 个项目、200 个会话，标题为中英混排超长文本，包含所有状态、各档水位和无 Strata / Mem0 的变体。
- 维度：360 / 420 / 600px × 中 / 英 × 浅 / 深色。
- 断言：X5–X7、X10–X15；Dock 在 Mem0 和 Strata 模拟件并排、composer 宽 360px 时不换行；悬停冻结；展开详情限高；浏览器 console error 为 0。

#### 6.3.3 隔离 DSH 实机测试（`scripts/e2e-020.mjs`）

- 环境：新建临时 `DSH_HOME` 与 Profile，`127.0.0.1` 随机端口，`--no-open`；模型走 Magpie，固定 `workbuddy/deepseek-v4.1-flash`，结果中写明 model id。
- 覆盖：AC-01 至 AC-04、AC-06、AC-08、AC-10、AC-14 至 AC-16、AC-19。
- 结束后清理：停止服务；删除临时 `DSH_HOME`、项目和运行时；校验 `~/.dsh/profiles/{desktop,web}/package.json` 前后 SHA-256 不变。

#### 6.3.4 三件套联合测试（T 系列，参考 interop J 系列写法）

环境：在一个临时 Profile 里同时安装 Slate、Strata、Mem0。

- Mem0 后端用 `DSH-Mem0/scripts/mock-mem0-server.mjs`，配置写死 `backend: server`，并设 `translateMemories: false`、`hygieneEnabled: false`。
- 需要分区的用例另做一次本地 OSS 冒烟：临时 collection、临时 history-db、测试 user id，跑完删除 collection。

| 编号 | 阶段 | 场景 | 通过标准 |
|---|---|---|---|
| T1 | 1 | 把另一会话的上下文推过 65% 和 75% | Slate 那一行先后显示过 warning 色与 error 色（error 来自轮次结束时的采样；Strata 随后整理上下文、下一次采样低于 75% 时变回 warning 或消失，属预期）；当前会话不显示；同一时刻 Slate 数字与该会话 Strata 卡片的 `上下文 %` 相差 ≤ 1 个百分点 |
| T2 | 1 | 触发一次 L2 折叠 | 该会话详情的「阶段」出现 topic；Slate 存储与快照中 grep 不到 `summary` 原文 |
| T3 | 1 | 带 origin 的仓库开两个 worktree，各开一个会话（Mem0 为 OSS 冒烟环境） | Slate 只有一个项目；项目名与 Mem0 chip 文本逐字相等 |
| T4 | 1 | 在 `~` 和 `default-workspace` 各开一个会话 | Slate 归入「未归属项目」；Mem0 chip 显示全局 |
| T5 | 1 | Mem0 使用 server（mock）后端 | 没有项目背景，没有「存入记忆」，没有任何占位，console 无错误 |
| T6 | 2 | OSS、分区开启、已有项目摘要 | 「项目背景 (N)」出现且文本已脱敏；关闭 `projectPartitions` 后下一份快照里隐藏 |
| T7 | 2 | 对一个 `done` 会话点「存入记忆」 | 测试 user id 的项目分区里新增 1 条记忆，metadata 为 `source: dsh`、`via: dsh-slate`；再次点击不重复写；测试结束后删除 |
| T8 | 1 | 三个 Dock 并排，右侧栏打开，composer 宽 560px | 顺序依次为 Mem0、Strata、Slate；不换行、不重叠；Slate 短句 ≤ 12 汉字宽 |
| T9 | 1 | 同一脚本分别在只装 Mem0 + Strata、三者都装的环境下跑（Mem0 状态相同） | 两种环境发给模型的**前两个**请求（系统提示词 + tools + 全部 messages；此时模型的回复尚未让两边分叉）在屏蔽宿主自己写入的两类字段后逐字节相同：①宿主时间戳（runtime-context 中的 ISO 日期时间，含可选的 `[时区]`），②宿主 Web 地址的端口（`http://127.0.0.1:<port>`）。两种环境先后在同一固定端口上运行 |
| T10 | 1 | 3 个会话并发运行，Slate 周期设为 10 秒 | 宿主侧「用户消息提交 → 请求离开宿主」的中位数，装与不装 Slate 相差 ≤ 5 ms；装 Slate 时宿主事件循环卡顿 p99 ≤ 10 ms。不比较首字延迟（上游网络噪声远大于 Slate 的影响） |

### 6.4 分阶段实施拆单

每个 PR 必须保持 `npm run verify` 全绿，只做本地提交，不推送。M2/M3/M4 可以并行开 worker，接口以 §5.2 / §5.3 为准。

| 里程碑 | PR | 内容 | 依赖 | 出口验收 |
|---|---|---|---|---|
| M0 | PR-0 探针与契约冻结 | 在隔离 DSH 中跑 P2–P9、P16–P18 探针，写 `probes.md`；vendor `project-scope.js` 与 sha256；生成快照 schema 夹具 `test/fixtures/snapshot-v3.json` | — | 探针结论由主控确认；P18 决定 `question` 是否实现 |
| M1 | PR-1 退役与存储 v3 | 删除 §1.5 全部内容；`index.js` 改为条件挂载；`store` v3；`legacy.js` 与迁移；`zero-token.test`；Client 暂时只显示空壳 Tab | M0 | AC-01（单元部分）、AC-09、AC-10（单元部分） |
| M2 | PR-2 采集引擎 | `tracker`、`reconcile`、`discovery`、`coldlog`、`identity`、`state-machine`、`snapshot`、`redact`；RPC 与 SSE 重写；Strata Phase 1 | M1 | AC-02 至 AC-08、AC-16、AC-19、AC-22（单元与夹具部分） |
| M3 | PR-3 右侧栏 UI | §4.2–§4.7，用夹具快照开发；悬停冻结；导航；派发与修复 | M1（可与 M2 并行） | AC-11 至 AC-15，`test:ui-stress` |
| M4 | PR-4 Dock、设置页与图标 | §4.8–§4.10；`lib/config.js`；`cordis.patch.yml`；热生效 | M1（可与 M2、M3 并行） | AC-17、AC-18、X10、X11 |
| M5 | PR-5 集成与 Phase 1 实机验收 | 联调 M2–M4；跑完整 `e2e-020`；T1–T5、T8–T10；文档与截图；`TESTING.md` | M2、M3、M4 | AC-01 至 AC-23（Phase 1 范围）全绿，由主控评审 |
| M6 | PR-6a（Mem0 仓库）+ PR-6b（Slate） | Mem0：`mem0Context` v1 与 milestone 监听（独立 PR，由 Mem0 主控评审）；Slate：项目背景与「存入记忆」 | M5，且 Mem0 已确认 §3.6 | T6、T7；AC-20 中的 Phase 2 各行 |
| M7（可选） | PR-7 诊断状态块 | `dshDiagnosisSlate` | M6，且 Mem0 诊断 v3 已合入 main | 共用 fixture 契约测试通过 |

发版门禁：M5（以及选做的 M6）完成后交用户亲测；用户明确下令前，不 push、不打 tag、不建 Release、不 publish。

---

## 7. 开工前请用户确认的默认值（已确认）

以下 4 项默认值已于 2026-11-28 由用户全部接受，按此执行：

1. **已确认** · **Dock 统计范围**：全部项目中除当前会话以外的会话。备选是只统计当前项目。
2. **已确认** · **0.1.2 的旧任务、检查、问题**：不进入新界面，只读保留并可在设置页导出为 Markdown。备选是在 `当前项目` 显示一行可折叠的只读遗留清单。
3. **已确认** · **`question`（待回答）状态**：已由 M0 探针确认实现（信号是 `typertGateway.getPendingRemoteEvents()` 的 `user-questions/request` 与 `ask_user_question` 的 `tool/call`，§2.7.2），不做文本猜测。
4. **已确认** · **Mem0 的 `captureSlateMilestones` 默认开启**：理由是只有用户点击才会触发。最终由 Mem0 主控确认。

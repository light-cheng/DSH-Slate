# DSH-Slate · 实施 SPEC

状态：v0.2.0 已完成实施与全量隔离验收（`FR-01`–`FR-17`、`AC-01`–`AC-16` 全绿；仅本地 Git 提交，待用户亲自验收后再决定远端推送、GitHub Release 与 npm 发布）  
版本：v0.2.0  
宿主基线：DeepSeek Harness `0.2.2-rc.5`（CLI：`/Applications/DeepSeek Harness.app/Contents/Resources/runtime/cli/bin/dsh`；向上兼容 `0.2.x`）  
发布门禁：完成实施与全量隔离验证后仅做**本地 Git 提交**；在用户亲自验收确认前，禁止远端推送（`git push`）、创建 GitHub Release 或发布 npm。

## 1. 要解决的问题

同一个项目经常被拆进多个 DSH 会话。用户目前需要逐个打开会话，才能知道谁在做什么、做到了哪一步、接下来交付什么、测试是否通过、还有什么问题。

插件在 DSH 右侧栏提供一份**项目级共享视图**。会话是执行者，任务和验收结果属于项目；会话结束后，项目状态仍然保留。

## 2. 产品原则

1. **项目状态高于会话摘要**：不依赖某段聊天记录继续存在。
2. **真实证据**：会话、测试、问题和进度来源必须可追溯；演示数据不得进入真实项目。
3. **用户可修正**：目标、验收标准、优先级、任务预估和下一交付物均可编辑，后续汇报不得静默覆盖手动调整。
4. **完成不等于验收通过**：代码写完、测试通过、用户验收是不同事实。
5. **扫读优先**：用户打开侧栏几秒后，应知道当前该看什么、点哪里。
6. **正常语言**：界面写“等待验收”“订单接口联调”，不写“Agent 估算”“状态同步”等实现视角术语。

## 3. 本版范围

### 包含

- 每个 DSH 工作区一个当前项目。
- 项目目标、验收标准、任务、关联会话、单项预估进度、下一交付物。
- 测试/验收记录、待修问题、最近动态。
- 真实会话通过工具汇报；用户通过侧栏编辑与确认。
- 点击任务或最近通过项，打开对应真实会话并保持项目侧栏可用。
- 深色与浅色主题，窄侧栏布局与键盘可访问性。
- 页面刷新和 DSH 重启后的项目状态恢复。

### 不包含

- 多工作区协作、账号体系、云端同步。
- 项目总完成度百分比、燃尽图、工时统计。
- 通用 Todo 管理、日历、甘特图。
- 自行接入 DSH 之外的模型或项目管理系统。
- 直接把 `prototype-plugin/` 原型代码作为生产实现发布。

## 4. 信息架构与界面

侧栏从上到下排列：

1. **标题与更新时间**：`项目进度`、刷新入口、最后更新时间（或错误提示）。
2. **项目目标**：一句可理解的目标、验收标准、编辑入口。
3. **任务概况**：进行中、待验收、待修问题数量。
4. **优先处理**：一条最高严重度的未解决待修问题（`P0 > P1 > P2`）或失败的验收记录；点击可跳转到对应问题或失败详情并展开。没有时收起。
5. **最近通过**：最近有通过证据的任务及简短证据；点击打开对应会话。没有时收起。
6. **任务列表**：优先级、标题、真实会话短 ID、工作状态、单项预估、下一交付物、手动覆盖标记、编辑与“恢复会话汇报”/完成/验收操作。
7. **验收记录**：通过、失败、验收中、未检查，附命令、退出码或结果摘要，支持展开失败摘要并溯源会话。
8. **待修问题**：严重度、标题、详情、来源任务和会话、解决状态（`open` / `resolved`）。
9. **最近动态**：真实状态变化，按时间倒序。

空项目显示真实空状态，不使用示例任务填满页面。

### 已确定的视觉与交互约束

- 默认请求约 `420px` 栏宽，允许用户手动调整，且后续不得静默重置用户已调宽度。
- 使用 DSH 的 `--dsw-*` 语义颜色、`--dsw-font-family` 和 `--dsh-content-font-size` 等主题变量；合并为单一规范样式表，不再层叠覆盖。
- 石墨单色为主，不使用绿色；交互态、滑杆、标题、编辑区与保存按钮一律保持灰阶，不使用蓝色。
- 已验收用 `✓` 和深色实心标记；未完成用灰点；普通完成用较浅灰色。
- 红色仅用于失败和严重问题；黄色仅用于等待或阻塞。
- 状态同时有文字或图标，不能只靠颜色区分。
- 正文不小于 `14px`，辅助信息保持 `12–13px`；编辑、跳转和详情展开均支持键盘操作与 `:focus-visible`、`aria-expanded` 语义。
- 保留纵向任务轴；不恢复米色纸面、衬线标题或大面积状态色。

## 5. 领域模型

以下为逻辑模型，具体落盘结构可调整，但字段语义不得省略。

### Project

- `schemaVersion`: `1`（v0.1）兼容无损升级至 `2`（v0.2.0）。
- `id`
- `workspacePath`：经 `realpath` 规范化的工作区绝对路径，作为项目隔离边界。
- `goal`
- `acceptanceCriteria: string[]`
- `manualOverrides`：至少覆盖 `goal` 与 `acceptanceCriteria`，记录用户手动编辑并支持恢复会话汇报。
- `observedExecutions?: ObservedExecution[]`（v0.2.0 新增，默认 `[]`）：有界滑动窗口（每工作区最多 `10` 条未被汇报吸收的受关注命令执行摘要），不存完整 stdout；字段含 `id`, `sessionId`, `toolName`, `command`, `status`（`passed | failed`）, `exitCode`, `outputSummary`（`<= 360` 字符）, `outputRef?`, `finishedAt`, `dismissed?: boolean`。
- `createdAt / updatedAt`
- `revision`：单调递增版本号，用于并发控制与界面刷新。

### Task

- `id / projectId`
- `title`
- `priority: P0 | P1 | P2`
- `workStatus: planned | in_progress | blocked | done`
- `progressEstimate: number`：0–100，只用于单项任务。
- `nextDeliverable`
- `sessionIds: string[]`：支持一个任务关联多个会话，也支持同一会话先后处理多个任务。
- `origin?: 'session' | 'manual'`（v0.2.0 新增，缺省 `'session'`）：手动创建的任务初始 `sessionIds: []`、`workStatus: 'planned'`，后续会话传入该 `taskId` 汇报后自动绑定真实 `sessionId`。
- `archived?: boolean` / `archivedAt?: string | null`（v0.2.0 新增）：已验收任务归档收纳标记，不删除历史验收记录与问题溯源。
- `manualOverrides`：按字段记录覆盖状态，至少覆盖 `priority`、`progressEstimate`、`nextDeliverable`（支持可选 `title`），并支持单字段或任务级“恢复会话汇报”。
- `createdAt / updatedAt`

工作状态与验收状态分开存储，不用一个自由文本字段同时承担两者。

### VerificationCheck

- `id / projectId / taskId`
- `title`
- `state: todo | running | passed | failed`
- `command?`
- `exitCode?`
- `outputSummary?`
- `outputRef?`：完整输出的本地受控引用，不把长输出塞进侧栏。
- `sourceSessionId`
- `verifiedBy?: 'evidence' | 'user'`
- `startedAt / finishedAt`

### Issue

- `id / projectId / taskId?`
- `severity: P0 | P1 | P2`
- `title / detail`
- `status: open | resolved`
- `sourceSessionId`
- `createdAt / resolvedAt?`

### ReportEvent

记录谁在哪次汇报中修改了什么，用于追踪和排查重复更新。至少保存真实 `sessionId`、时间、任务 ID 和变更字段列表。

## 6. 功能要求

### FR-01 项目隔离

状态必须按规范化 `workspacePath` 隔离。两个工作区同时打开时，不得共享目标、任务、验收记录或待修问题。

### FR-02 真实会话汇报

提供模型可调用的项目汇报工具（如 `project_progress_report`）。开始、取得实质进展、运行测试、发现问题或完成工作时汇报。

- **权威身份与工作区（基于 `0.2.2-rc.5` 实测修正）**：Web 与 Headless 下 `exec.agent` 均提供 `exec.agent.id` / `exec.agent.session.header.id` 及 `exec.agent.session.header.cwd`（辅以 `ctx.workingDirectory`）。工具入参**不得**再接收可伪造的 `sessionId` 字符串，必须由 Host 直接从执行上下文读取真实会话 ID 与工作区路径。
- 一个会话不能冒充或修改另一个会话的身份。
- 每次汇报仅增量替换该会话对应任务、检查与来源问题的明细，避免中间汇报与最终汇报重复产生问题记录。

### FR-03 动态更新与恢复

- 新汇报后，已打开的侧栏应在 2 秒内更新。
- 页面刷新和 DSH 重启后状态仍存在。
- Web 进程与多个 Headless 进程同时写入同一工作区时，不能因内存缓存覆盖或文件竞争而丢失更新。
- 写入或操作失败时界面必须捕获异常并明确提示失败，不得静默报错或先展示未落盘的成功状态。

### FR-04 用户编辑

用户可编辑项目目标、验收标准、任务优先级、单项预估和下一交付物，并支持手动删除过期或误生成的任务卡。

- 手动调整的字段（含项目目标、验收标准及任务可编辑字段）必须有可见标记，并提供“恢复会话汇报”入口。
- 恢复前，后续会话汇报可以继续更新工作状态、执行动态和测试证据，但不得静默覆盖这些手动调整字段。
- 删除任务需经界面行内二次确认，仅删除该任务及与其绑定的验收检查，关联问题降级保留为工作区级待修问题。

### FR-05 完成与验收

- 标记任务完成不能自动增加已验收数量。
- 测试失败可以属于一个已完成的检查任务，但不能显示为通过。
- “验收通过”必须关联实际测试证据或明确的界面用户确认；模型自己的文字声明不能单独充当测试执行证据。
- **已确认开启：自动证据核对**：当模型通过汇报工具声称 `state: "passed"` 时，Host 从当前 `exec.agent.session` 真实命令工具执行记录（兼容宿主内置 `bash`/`pwsh`/`shell` 与 `dsh-ops` 的 `ops_bash` 等 `tool/call` / `tool/result`，含 `script_path`、显式中断/权限拒绝标记与 Windows 斜杠/引号归一化匹配）核对是否存在对应的真实命令运行且 `exitCode === 0`；若缺少真实成功记录或实际退出码非 0，则拒绝标为通过，降级记录并标注缺少真实测试证据。用户在侧栏手动点击的“验收通过”继续独立生效。

### FR-06 问题与验收记录

- 同一来源的后续汇报可按稳定 `Issue.id`（而非仅靠标题匹配）更新或将原问题标记为 `resolved`，不重复创建。
- 问题标题自动规范化：剥离模型或历史数据中标题开头重复携带的 `[P0]`–`[P2]`、`【P0–P2】` 或 `P0:`/`P1：`/`P2-` 等冗余严重度前缀（不截断如 `P2P ...` 等有效正文词汇），并在上下文提示词中将级别放到标题后括号内以防止重复抄入。
- 失败的验收记录可以展开查看摘要、命令与退出码，并能溯源到来源会话。
- **跨会话检查接力**：同一 `taskId` 下，后续会话上报真实已执行检查（`passed` / `failed`）时自动清理早期会话遗留的未执行 `todo` 占位检查（且支持通过 `check.id` 跨会话精确更新），同时保留其他会话已有的真实通过/失败记录。

### FR-07 会话导航

- 点击任务标题或“最近通过”项时，优先解析真实 `sessionId`（若主会话已缺失或归档但同任务存在其他活跃 `sessionId`，自动回退至最近活跃会话），通过 `ctx.uiWorkspace.openSession(sessionId)` 跳转，不按标题搜索。
- 目标会话已删除或已归档时，禁止盲目调用 `openSession` 导致主视图跳回空主界面，应就地提示会话不可跳转及处理引导，并在任务/检查/问题条目中标明“会话已删除/已归档”。
- 导航到目标会话后，项目页应在目标会话中保持打开或自动重新打开（基于 `ctx.sidebarRight.openTabIn` 与 `mounted` 状态）。

### FR-08 顶部行动信息

- 不显示项目总百分比。
- 任务概况、优先处理和最近通过全部由真实状态派生。
- 没有对应内容时收起该区块，不显示假数据或占位卡片。

### FR-09 主动汇报引导与轻量冷启动

- **日常会话主动汇报**：在宿主支持 `systemPrompt` 时条件挂载轻量规则，仅当工具对当前会话可见时生效（具体静态化与按需状态读取由 `FR-10` 升级替代）。
- **目标紧凑约束**：`projectGoal` 引导一句话简短概括（建议 25 字以内），侧栏目标字号收敛至 `16px`，避免长段说明挤占任务轴。
- **零 token 工作区线索与可控初始化**：空项目除保留真实空状态计数与隐藏优先/最近区块外，还提供只读工作区线索（根目录 Git 分支/标签/未提交数/最近提交，以及通过 `session/list` 读取 `projections.values.title` 并过滤空白草稿的历史会话真实标题与跳转入口），支持通过受控单步提示一键触发「快速初始化」或「手动填写目标」。

### FR-10 KV-Cache 友好的静态引导与按需读取（`project_progress_get`）

- **完全静态 `systemPrompt.section`**：`dsh-slate:project-progress` 仅输出固定不变的精简协作规范（约 150–250 字，不拼入任何动态任务/检查/问题/修订号/时间戳），确保同一工作区进度如何变化都不改动系统提示词前缀，保护模型 KV-Cache / Prompt Cache；保留工具可见性守卫。
- **只读工具 `project_progress_get`**：参数可选 `{ includeArchived?: boolean }`（默认 `false`），禁止传入可伪造的 `sessionId`/`workspacePath`，由 Host 从 `exec.agent` 解析权威工作区，返回目标（含锁定状态）、项目级验收标准、未验收任务 `taskId`、未通过与待检检查 `checkId`、未解决 `issueId`。
- **汇报返回值自带轻量索引**：`project_progress_report` 返回文本附带本次 `taskId` 与剩余未关闭失败检查/开放问题索引，减少同一会话内重复查询。

### FR-11 受控完整测试输出查看（`outputRef` 闭环）

- 新增 RPC `getCheckOutput`（入参 `{ sessionId?, workspacePath?, checkId?, observedId? }`）：Host 仅按当前权威工作区记录查表获得 `outputRef`，不接受客户端直接传入路径，且强制校验目标路径位于 `${DSH_HOME}/storages/dsh-slate/outputs/${workspaceKey}/` 内（阻断路径穿越），返回 `{ content, bytes, truncated, fileName }`。
- 验收记录展开区在存在 `outputRef` 时提供「查看完整输出」按钮，按需拉取并在灰阶等宽限高滚动代码块内展示，支持「复制输出」与「收起」；文件缺失时优雅提示。
- 删除任务或淘汰旧实测记录时，同步清理不再被引用的孤立输出文件。

### FR-12 子路径部署兼容与低开销实时同步

- Client 端 RPC 与 SSE 路径基于当前页面目录解析相对路径（兼容 `/` 与 `/dsh/` 等反向代理子路径部署），不再写死根绝对路径 `/api/dsh-slate/...`。
- SSE 建连并收到状态后停止前端定时轮询；仅在 SSE 断线时启动退避降级轮询（`3000ms → 6000ms → 12000ms`），重连后停止轮询；`document.hidden` 或侧栏 Tab 不可见时暂停降级轮询，恢复可见时单次对齐 `getState`。
- `store.watchWorkspace` 在原生 `fs.watch` 生效时将兜底 `stat` 轮询间隔放宽至 `5000ms`。

### FR-13 轻量被动实测感知与实时运行态

- **任务实时运行态**：复用 `useSessions` 活跃运行态标识，在关联活跃会话运行期间于任务行展示石墨单色指示点与 `运行中` / `Running` 文案。
- **Host 轻量被动实测监听（0 Token，条件挂载）**：通过 `ctx.inject(['sessions'], ...)` 条件挂载；入口第一行过滤非 `tool/call` / `tool/result` 事件，严禁处理流式文本/思考 chunk 或克隆整会话；仅追踪 `SHELL_TOOL_NAMES`，命中测试/构建/检查特征或非纯探测的失败命令（过滤 `ls`/`grep`/`rg`/`mdfind`/`if`/`for`/版本探测/`node -e`/`python -c` 等只读环境查询噪声）时在命令结束落盘至 `observedExecutions`（最多 10 条滑动窗口，长输出落盘为 `outputRef`）；后续 `project_progress_report` 汇报匹配命令时自动吸收去重；宿主无事件接口时静默降级。
- **侧栏「最近实测（未归档）」**：仅在存在未吸收且未忽略条目时展示，支持「关联到任务」（RPC `attachObservedCheck`，Host 直接写入 `verifiedBy: 'evidence'` 并压缩过长命令标题至 ≤72 字）、「查看输出」与「忽略」（RPC `dismissObservedCheck`）。

### FR-14 侧栏行动闭环（修复会话 / 任务派发 / 手动建卡 / 单条清理 / 已验收折叠与归档）

- **一键「新建会话修复」**：在未解决待修问题与失败验收记录详情中（`canQuickInit` 可用且处于在线宿主协议 `http:` / `https:` / `dsh-app:` 时）提供「新建会话修复」按钮，通过 RPC `dispatchFixSession` 复用 `typertGateway`（`session/create` + `session/prompt` + `browserPeer`）带入目标 `taskId`、`issueId`/`checkId`、失败命令与错误摘要，创建后跳转新会话并保持右侧栏展开。
- **任务派发（新会话或已有会话）**：所有未验收且未归档的任务支持「派发任务」（RPC `dispatchTaskSession`），行内可选择派发至「新建会话」、当前会话或同工作区其他未归档活跃会话（Host 严格校验归属工作区并拒绝已归档或跨工作区会话）；派发后即时绑定会话 ID 并将 `planned` 转为 `in_progress`；新建任务表单同时提供「创建任务」与「创建并派发」。
- **手动新建任务与单条清理**：任务轴头部提供灰阶行内表单（标题、优先级、下一交付物），通过 RPC `createTask` 创建 `origin: 'manual'` 任务；编辑任务支持修订标题；验收记录与待修问题均支持行内两步确认单条删除（RPC `deleteCheck` / `deleteIssue`，并同步清理孤立输出文件）。
- **已验收折叠、筛选与归档**：未验收任务优先排序；已验收任务 `>= 3` 条时默认折叠进底部「已验收任务（N）」；任务总数 `> 5` 时显示轻量筛选（`待处理` / `全部` / `已验收`）；已验收任务支持行内「归档 / 取消归档」（RPC `archiveTask`）。

### FR-15 完整中/英双语 UI 与工具引导（i18n）

- 建立 `plugin/src/i18n/zh.js` 与 `plugin/src/i18n/en.js` 字典与格式化器；`scripts/verify.mjs` 校验双语键集 100% 一致。
- 语言探测优先级：侧栏手动偏好（`localStorage`）→ 宿主客户端语言源 → `navigator.language`；侧栏头部提供极简灰阶语言切换按钮（`中 / EN`），切换即时生效。
- Host 静态 Prompt 与工具 schema 使用清晰精炼的双语友好规范，引导模型跟随当前用户对话语言撰写任务与摘要。

### FR-16 可信交付摘要一键导出（Markdown Copy）

- 非空项目时在侧栏头部提供「复制交付摘要」按钮（剪贴板 + 只读文本框兜底 + 单色确认提示）。
- 纯函数 `formatDeliveryMarkdown(view, locale)` 导出项目目标、验收标准、任务与验收证据表（区分 `实测通过 [command · exit 0]` / `人工确认` / `未通过` / `待验收`）、未解与已解问题；严格不含项目总完成度百分比、不含本机绝对用户目录路径。

### FR-17 终端用户文档与核心价值演示升级

- 升级根目录与 `plugin/` 下的 `README.md`、`README.zh-CN.md`、`docs/plugin-page.{en,zh-CN}.md`、`RELEASE.md`：补齐 `desktop` vs `web` profile 安装对照表、30 秒自检步骤、macOS/Windows `dsh` 路径、`/dsh/` 反向代理子路径与 KV-Cache 零击穿说明，以及新版实测截图；文档聚焦 DSH-Slate 自身定位，不绑定或提及第三方插件仓库。

## 7. 技术边界（基于 DSH `0.2.2-rc.5` 源码核实）

### 打包与入口

- 正式插件代码位于 `plugin/`，合并为统一插件入口并通过 `ctx.inject(['connection'], ...)` 条件挂载 Web 传输能力，使单一 `cordis.patch.yml` 声明同时兼容 Headless、Web 与 Desktop。

### Host 存储与并发

- **不要直接使用 `ctx.storage` / `dsh-storage-json`**：宿主 `dsh-storage-json` 按单进程单写者与内存缓存设计，在 Web 服务与多个 Headless 进程并发写入场景下会互相覆盖或读到陈旧状态。
- 必须按规范化 `realpath(workspacePath)` 哈希隔离存储在 `${DSH_HOME}/storages/dsh-slate/` 下，配合跨进程锁与原子写入（或内置 `node:sqlite` WAL 模式）以及文件监听实现跨进程一致性与实时推送。

### 认证通道（RPC / Fetch）

- 淘汰原型中的无鉴权 `webServer.register` 路由。
- 实测 `0.2.2-rc.5` 的 `ctx.connection.rpc.handle` 在子插件上下文中会触发 `dsh-client-connection` 内部 `cannot get property "webServer" without inject` 异常；正式实现沿用宿主内置插件一致模式，通过 `ctx.connection.fetch.register` 挂载 `/api/dsh-slate/rpc`（`POST`）与 `/api/dsh-slate/events`（`GET` SSE 流），完整复用宿主 `/api` 入口的 `BrowserAuth`、Host/Origin 防护与 `owner` Peer 鉴权（未认证请求返回 HTTP `401`）。

### Client 与宿主 UI 约束

- 通过 `ctx.sidebarRightTabs` 和 `ctx.slots` 注册右侧栏页面；`guide` 定义为带 `id` 的数组。
- 组件不得直接取得 Cordis `ctx`；服务通过注册时的普通数据、回调或受支持 hooks 注入。
- 主题读取 DSH `--dsw-*` token，不建立第二套全局主题，不导入其他功能插件的内部组件。
- **栏宽支持边界**：`0.2.2-rc.5` 的 `LayoutController` 尚未暴露 `ctx.layout.requestRightbarWidth`。实现时优先探测公开 API；回退到 `ctx.layout.panels?.setRightbar?.(420)` 时，仅在首次打开且用户尚未手动调整宽度时应用一次，避免覆盖用户拖动结果。
- **跨会话保持**：利用 `ctx.sidebarRight.openTabIn(sessionId, kind)`、`tabsIn(sessionId)` 与 `mounted` 在会话切换后恢复项目标签页。

### 动态 Prompt 注入与工作区冷启动边界

- **`systemPrompt.section` 条件挂载**：通过 `ctx.inject(['systemPrompt'], ...)` 条件挂载（`interpolate: false`，`order` 取 `TOOL_BASH + 20` 兜底 `520`），避免在无 `systemPrompt` 的最小 Headless Host 中阻塞工具注册；因 section `text(context)` 在 `0.2.2-rc.5` 为同步回调，存储层提供 `readSync(cwd)` 以避免阻塞事件循环。
- **工具可见性守卫**：回调内通过 `tools.get('project_progress_report', agent)` 探测；当预设关闭汇报工具时返回空串，避免向无权调用的模型注入死规则。
- **受控「快速初始化」网关边界**：通过 `ctx.get('typertGateway')` 调用宿主 `session/create` 与 `session/prompt`（仅携带存在时的 `connection.browserPeer`，且 `workspaceId` 与 `cwd` 按宿主契约互斥传递），将冷启动提示直接预填 Git 与根目录文档名，限制只读 1–2 个概览文件并立即汇报 `todo` 基线，防止无边界扫库消耗大量 token。

## 8. 安全与隐私

- 项目状态只保存在当前工作区对应的受控本地存储，不写入全局共享示例文件。
- 不在日志、截图、源码或测试产物中保存 API Key、账号 token 或完整凭据。
- Magpie Key 只通过临时进程环境注入，不写入项目、Profile 补丁或测试证据。
- 测试服务器仅绑定 `127.0.0.1` 和随机空闲端口。
- 长测试输出使用受控本地引用；侧栏默认只展示摘要。

## 9. 验收场景

### AC-01 空项目

打开没有汇报的工作区，只显示目标编辑和真实空状态；进行中、待验收、待修问题数量均为 0，优先处理与最近通过区块隐藏。

### AC-02 真实多会话项目

在临时书店项目中创建三个真实 DSH 会话，分别执行订单、到店自取和移动端检查：

- 会话实际读取/修改指定项目文件。
- 订单和自取测试独立重跑均通过。
- 移动端测试如实失败，并产生可追溯问题。
- 侧栏显示三个不同的真实会话 ID，且工具未传递任何伪造身份参数。

### AC-03 手动调整与恢复

用户修改项目目标或将任务预估从 100% 调为 65%；原会话再次汇报 100% 和新目标后，界面仍保留用户手动值并显示手动标记，同时保留新的真实测试证据。执行“恢复会话汇报”后才允许再次采用会话汇报值。

### AC-04 完成与失败

一个检查任务可以标记完成但验收失败；它计入待处理，不计入通过。完成操作本身不得将通过数量加一。

### AC-05 会话导航与跨会话保持

在两个真实会话间点击对应任务或“最近通过”项，正文和页面标题切换到目标会话，且项目进度侧栏在目标会话中保持可用。

### AC-06 持久化、并发与重启恢复

页面刷新和 DSH 重启后状态一致；至少两个会话连续或并发写入（包括 Web 与 Headless 跨进程写入）时，所有任务和最新明细均保留，不丢更新、不产生重复问题。

### AC-07 视觉、单色与可访问性

在 1600px 宽窗口中，侧栏初始请求约 `420px`，且用户拖动改变宽度后不被重新覆盖；浅色和深色均实际截图。编辑区与交互态保持灰阶、无蓝色无绿色；正文不小于 `14px`，辅助信息 `12–13px`；键盘可操作编辑、跳转和详情展开。

### AC-08 隔离与清理

测试只使用新建临时 `DSH_HOME`、Profile 和项目。结束后停止服务器，删除临时 Profile、会话、项目文件与测试环境变量。现有 `~/.dsh` 的 `desktop`、`web` 不得被安装、修改或重启。

### AC-09 KV-Cache 静态 Prompt 与按需读取闭环

同一工作区连续 3 次状态变更前后，`systemPrompt.section` 输出字节 SHA-256 100% 恒等；新开真实会话通过 `project_progress_get` 获取既有 `taskId`/`issueId` 并准确续接汇报，不产生重复任务。

### AC-10 完整输出查看与越权防护

>400 字符与 >64KiB 截断测试输出均可在侧栏点击「查看完整输出」展开与复制，`getState`/SSE 载荷不膨胀；越权 `../` 路径与跨工作区 `checkId` 请求均被拒绝。

### AC-11 子路径反代与 SSE 节流

在模拟 `/dsh/` 子路径反代前缀下 RPC 与 SSE 全部成功（0 次 404）；SSE 建连稳定 10 秒内前端额外 `getState` 轮询为 `0` 次；断线后降级轮询、重连后恢复 `0` 轮询。

### AC-12 轻量被动实测感知与实时运行态

真实会话运行测试但未调用汇报工具时，侧栏出现「最近实测（未归档）」及真实退出码，一键关联任务后生成 `verifiedBy: 'evidence'` 验收记录；流式回复期间不触发写放大；活跃任务显示 `运行中` 并在结束后消退。

### AC-13 侧栏行动闭环

手动新建任务可被真实会话通过 `project_progress_get` 认领推进；点击失败检查或 P0 问题的「新建会话修复」实际创建新会话并带入上下文，修复实测通过后原失败项与问题正确收敛；≥3 条已验收任务默认折叠，支持筛选与归档。

### AC-14 双语完整性与单色合规

`verify.mjs` 校验 `en`/`zh` 词典键 100% 对齐；中/英双语浅深色实测截图无硬编码混杂文案、无蓝/绿违规、正文 `>= 14px`、浏览器错误 `0`。

### AC-15 Markdown 交付摘要导出

导出内容准确区分实测退出码通过与人工确认、列出未解/已解问题；不含项目总完成度百分比、不含本机绝对用户目录路径。

### AC-16 打包、文档与本地提交门禁

`npm run verify` 与 `npm pack --dry-run` 全绿；`HANDOFF.md` / `TESTING.md` / `SPEC.md` / `RELEASE.md` 同步更新至 `0.2.0`；**仅做本地 `git commit`，未执行任何远端推送、Release 或 npm 发布**。

## 10. 实施顺序

### v0.1（已完成）

1. 已确认开启 FR-05 自动证据核对策略，在 `plugin/` 建立正式工程结构（含构建与 `scripts/verify.mjs`）。
2. 已实现工作区隔离存储、跨进程文件锁与领域模型，通过并发、隔离、手动覆盖与证据核对单元测试。
3. 已接入 `ctx.connection.fetch` 认证通道（`/api/dsh-slate/rpc` 与 SSE `/api/dsh-slate/events`）、权威会话身份汇报工具与变更通知。
4. 已按单色视觉规范重写 Client，合并样式并实现跨会话侧栏保持、保留拖动宽度与键盘可访问性。
5. 已按 `AC-01` 至 `AC-08` 在隔离 DSH 环境中执行完整真实验收，保存新执行证据与截图并清理临时环境。

### v0.2.0（拆票执行，见 `.scratch/v0.2.0/README.md`）

1. `T01`：宿主接口探针 + `schemaVersion: 2` 领域模型与存储基座。
2. `T02` / `T03` / `T04`（并行）：静态 Prompt + `project_progress_get`、被动实测观察器 + 修复会话派发 + RPC 扩展、双语字典 + Markdown 交付导出 + 构建/验证门禁。
3. `T05` → `T06`：Client 传输/日志查看器/i18n/导出底座 → Client 被动实测与行动闭环。
4. `T07` → `T08`：隔离 DSH Profile（Magpie DeepSeek Key）全量 `AC-01`–`AC-16` 真实验收与截图 → 升 `0.2.0` 文档打包与**仅本地 `git commit`**。

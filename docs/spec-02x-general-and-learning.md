# DSH-Slate 0.2.x 规格：通用任务适配、项目级规则层与可选自学习

| 项 | 内容 |
|---|---|
| 适用版本 | **0.2.x**（不升 `0.3.0`；当前暂不发版，版本号待定，不修改 `plugin/package.json` 版本号） |
| 基线 | `origin/main` `4de9d1e`（`0.2.4`），承接 `SPEC.md`（末尾为 `FR-32`、`AC-39`、`X21`、`M13`） |
| 新编号段 | `FR-33` – `FR-39`、`AC-40` – `AC-52`、`X22` – `X24` |
| 核心原则 | 1. DSH 是**通用任务 Agent**，不只是软件开发 Agent；2. 自学习默认关闭（关闭时 0 Token、不改变会话内任何请求），开启后会话外调用 DSH 默认模型；3. 用户手动选择和撤销永远优先于自动判断与自学习 |
| 发版门禁 | 本轮所有改动留在功能分支本地，**暂不发版、不定版本号、不推 main、不打 tag、不 publish** |

---

## 1. 背景与目标

真实使用（如通用报告产出工作区 `demo-report`）暴露了 0.2.4 的四类问题：
1. **范式错配**：Slate 默认把所有工作区当软件代码仓，在报告/测试/数据类项目里反复推送「改后没重测」；
2. **默认路径分类过粗**：`files.js` 只把 `.md/.mdx/.txt/.rst/.adoc` 与 `docs/` 当文档，其余（`.pdf/.png/.pptx/.docx/.xlsx/.csv` 等产出物）全判为 `'code'`；
3. **引擎机制缺陷**：
   - `onTurnStopping` 仅按单个 `causeId` 防重，多个 runner 同时过期会在同一轮连续拦截 3–4 次，迫使模型原地复读收尾；
   - `onTurnDiff` 把本轮 `workspace/changes` 的 bash 产物和删除清理统一打上 `rm.turnShellAt`，把验证前生成的旧文件「拉」到验证之后；
   - B 级文件名猜测脚本（如 `scripts/build_report.py`）和单语言检查器（如 `python -m py_compile`）被无关产物触发 `stale`；
4. **旧自学习方案死锁**：原 `claude/next-plan` 把模型迁就重跑通过（`rerun-pass`）标成「对的提醒（中）」并锁进 G2 集合包含，导致误报越容易逼模型重跑、自学习越无法消除；且发版硬卡在 Mem0 排期。

本规格将整个 0.2.x 升级拆分为 **3 个波次、6 个文件边界完全正交的任务（`T-A` – `T-F`）**，支持按波次并行派发、独立单测、最终汇总到隔离 DSH + 真实 DeepSeek 模型实机验收。

---

## 2. 需求规格（`FR-33` – `FR-39`）

### FR-33：通用任务模式与按项目提醒策略
- 将 8 种提醒分为两组：
  - **通用协作组**（`GENERAL_REMIND_KINDS`）：`conflict`、`relay`、`recon`、`loop`
  - **代码验证组**（`CODE_REMIND_KINDS`）：`failing`、`gap`、`stale`、`regress`
- 每个项目具备工作模式 `mode ∈ { 'auto', 'code', 'general' }`（存盘于 `v3/state/projects/<projectId>.json`，默认 `'auto'`）：
  - `'auto'` 时由 0 Token 本地启发式 `detectProjectMode(roots)` 判定 `detectedMode`：
    - 任一项目根存在软件工程清单文件（`package.json`, `pyproject.toml`, `setup.py`, `setup.cfg`, `Cargo.toml`, `go.mod`, `pom.xml`, `build.gradle`, `build.gradle.kts`, `CMakeLists.txt`, `Makefile`, `justfile`, `composer.json`, `Gemfile`, `deno.json`, `deno.jsonc`, `mix.exs`, `Package.swift`, `pubspec.yaml`, `stack.yaml`, `build.zig`, `meson.build`, `tsconfig.json`，或 `*.csproj` / `*.sln`）→ `'code'`；
    - 否则 → `'general'`。
  - 生效模式 `effectiveMode = mode === 'auto' ? (ruleMode || detectedMode) : mode`（用户手选 `code`/`general` 永远覆盖自动识别与学到的模式规则）。
  - 当 `effectiveMode === 'general'` 时，该项目的有效提醒仅开启通用协作组，**自动关闭代码验证组（`failing` / `gap` / `stale` / `regress`）**；用户手选 `'code'` 时按全局提醒档位生效。
- 项目卡展示当前模式（如 `通用任务` / `代码开发`）并支持一键切换（RPC `setProjectMode`）。

### FR-34：路径分类、单轮拦截上限、时间戳与内置检查器常识
1. **非代码产出默认分类**（`src/files.js`）：
   - 保留 `DOC_EXT`（`.md .mdx .txt .rst .adoc`）与 `docs/` → `'doc'`；
   - 新增 `NON_CODE_EXT`（媒体、图表、报告、办公文档、归档、字体、二进制产物：`.pdf .png .jpg .jpeg .gif .webp .bmp .tiff .tif .ico .svg .pptx .ppt .docx .doc .xlsx .xls .csv .tsv .zip .tar .gz .tgz .bz2 .xz .7z .rar .mp4 .mov .avi .mkv .mp3 .wav .flac .ogg .ttf .otf .woff .woff2 .eot .bin .exe .dll .so .dylib .dmg .pkg .wasm .parquet .feather .arrow`）→ 默认归为 `'doc'`（不作为 `'code'` 触发 `gap` / `stale`）；
   - `classifyPath(rel, isIgnored, ruleClassify)` 支持规则层覆盖（`'code' | 'doc' | 'ignore'`），规则命中优先于内置默认。
2. **单轮总拦截上限**（`src/remind/engine.js` `onTurnStopping`）：
   - 同一轮（`turn`）内无论多少个 cause / runner 同时成立，`onTurnStopping` **最多拦截 1 次**（`rm.turnGateCount >= 1` 即放行），彻底杜绝同一轮接力拦截导致模型复读收尾。
3. **`onTurnDiff` 时序防漂移**（`src/remind/engine.js`）：
   - `onTurnDiff(rec, paths, meta)` 仅对**无法证明早于验证**且**非纯删除**的新增/修改路径更新 `lastCodeEditAt`；
   - 若本轮已经有过通过的检查（`rm.lastVerifyAt >= rm.turnStartAt`），且 `turn-diff` 没有比该检查更晚的真实文件写工具调用（`via === 'tool'`）或 bash 写操作（`rm.lastGuessEditAt > rm.lastVerifyAt`），则 `turn-diff` 的补录时间戳**不超过 `rm.lastVerifyAt`**（避免把验证前由脚本生成的图片/PDF 盖成验证后修改）。
   - 同时支持从 `workspaceChanges.summary` 识别 `status === 'deleted'`，纯删除文件不更新 `lastCodeEditAt`。
4. **内置单语言检查器覆盖范围 + B 级脚本不参与 `stale`**（`src/runner-scope.js` + `src/remind/engine.js`）：
   - `judgeStale` 跳过 B 级猜测脚本（如 `scripts/build_report.py`、`check_x.py`），与 `failing`（0.2.2）口径一致；
   - 内置单语言检查器映射（`runnerCoversPath(sig, relPath, rules)`）：
     - Python 检查器（`py_compile`、`compileall`、`ruff`、`mypy`、`flake8`、`pylint`、`pyright`、`basedpyright`、`bandit`、`pytest`、`unittest`）：仅覆盖 `**/*.py` 及 `pyproject.toml` / `setup.cfg` / `requirements*.txt`；
     - TypeScript 检查器（`tsc`）：仅覆盖 `**/*.{ts,tsx,mts,cts,js,jsx,mjs,cjs}` 及 `**/tsconfig*.json` / `package.json`；
     - Rust 检查器（`cargo`、`clippy`）：仅覆盖 `**/*.rs`、`Cargo.toml`、`Cargo.lock`、`build.rs`；
     - Go 检查器（`go`、`golangci-lint`、`staticcheck`）：仅覆盖 `**/*.go`、`go.mod`、`go.sum`。
   - 若某 runner 存在用户或学习写入的 `runnerCoverage` 规则，优先使用规则。

### FR-35：声明式规则配置层（原 M14 升级版）
- 文件位置（全部位于 `v3/rules/`，满足 X23）：
  - `${DSH_HOME}/storages/dsh-slate/v3/rules/global.json`
  - `${DSH_HOME}/storages/dsh-slate/v3/rules/projects/<projectId>.json`
  - `${DSH_HOME}/storages/dsh-slate/v3/rules/history.jsonl`（版本历史，只追加）
  - 可选只读仓库文件：`<projectRoot>/.dsh/slate-rules.json`（Slate 绝不写入）
- Schema：`schema: "dsh-slate.rules/1"`，每个文件 ≤ 256 KiB、≤ 500 条规则；**严禁正则**（X24），只允许 token 列表、命令前缀与安全 glob（`*`, `**`, `?`, `{a,b}`，禁止 `/` 或 `..` 开头）。
- 支持的 6 种规则 `type`：
  1. `verifyCommand`：`match: { exe, args?, script?, path? }`，`effect: { tier: 'A' | 'B' | 'none' }`（`none` 仅允许项目级）
  2. `probeCommand`：`match: { exe? , path? }`，`effect: { probe: true }`（只加不删）
  3. `pathClass`：`match: { glob: string[] }`，`effect: { class: 'code' | 'doc' | 'ignore' }`（禁止全匹配 `**` / `*`）
  4. `runnerCoverage`：`match: { runner: string }`，`effect: { covers: string[] }`（`covers` 不可为空）
  5. `fileDependency`：`match: { from: string[] }`，`effect: { readBy: string[] }`
  6. `projectMode`：`match: { project: true }`，`effect: { mode: 'general' | 'code' }`（仅允许项目级）
- 6 层合并顺序（后者覆盖前者）：
  `builtin → global.learned → global.user → project.learned → project.repo(readonly) → project.user`
- 降级：文件损坏 / schema 不识 / 超限 → 跳过该层并回退上一好版本，记录 `fileError` 供界面灰字提示；单条不合法 → 仅跳过该条；判定抛错 → 外层 try/catch 退回内置判定。
- 性能：加载与变更时编译为内存查找表，500 条规则下单次判定 < 0.5 ms。
- 撤销与版本：支持 `disable`（30 天同键冷却）、`enable`、`revert-to`、`disableLearned` 全局开关。

### FR-36：「这条不对」与即时确定性规则闭环
- 在提醒记录行菜单新增「这条不对」（RPC `reportWrongReminder`）：
  - 可选理由：`not-code`（改的不是代码）/ `is-check`（这个命令就是验证）/ `expected-fail`（这次失败在预期之内）/ `not-same`（不该算同一件事）/ `wrong-mode`（本项目不是代码测试项目）/ `other`（其他），加可选说明（≤ 200 字）。
  - **立即效果**：
    1. 按「知道了」关闭当前原因（同一原因不再提醒）；
    2. 写入 `v3/learn/feedback.jsonl`（加锁原子追加，≤ 500 条 / 90 天）；
    3. **即时快捷规则**：由 `quickRulesForReminder(entry)` 确定性生成 1–3 条候选规则（如「切本项目为通用任务」「忽略 `*.<ext>`」「忽略 `<dir>/**`」「不再将 `<runner>` 视为验证」），用户点击其中任一项时经 `applyQuickRule` **当场写入项目用户规则并立即生效（0 Token）**。

### FR-37：可选自学习引擎（修正版 M15–M16）
- **总开关默认关闭**（`learnEnabled: false`）：关闭时 Slate 发起的 LLM 请求为 0；开启后仅在会话外调用 `ctx.llm` + `agentDefaultModel`，不带 `sessionId`，带 `purpose: 'dsh-slate/rule-learning'`（X22），**会话内请求仍逐字节不变**。
- **输入抽取与脱敏**（`src/learn/extract.js`）：
  - 锚点：提醒锚、反馈锚（「这条不对」）、漏报待查锚（最多 5 个，仅用户原话通过机械校验才升为漏报强标签）。
  - 白名单事件：`user/message(user)`（≤300 字）、`user/message(dsh-slate)`、`assistant/message`（**先 `redactBlock` 脱敏再截断**，每条取末尾 ≤600 字，每锚合计 ≤2000 字，不作为落盘证据原文）、`tool/call(shell)`（≤400 字）、`tool/result(shell)`（≤1500 字）、`tool/call(write/edit)`（仅相对路径）、`turn/start|end`。
  - 一律排除：`request/context`、`request/header`、`system/message`、`runtime-context`、其他插件 notice、子代理与机器维护会话。
- **修正后的回放与双轨验证**（`src/learn/replay.js`）：
  - **解除 `rerun-pass` 死锁**：
    - 硬正例 `P_L` **仅包含** `rerun-fail`（重跑确实抓出失败）和 `fixed`（失败确实被修好）；
    - `check-pass` / `rerun-pass` 标为**中性（neutral）**，不锁进 `P_L`；
    - 强误报：`feedback.jsonl`（「这条不对」）；弱误报信号：同一 `stale` 反复触发后模型解释无需重跑。
  - **安全门禁**：
    - G1：消除至少 1 条误报，或对应当前反馈锚；
    - G2：不得消除任何硬正例（`P_L ⊆ T(C1)`）；
    - G5：内置金标准用例（空项目上的标准软件命令/路径）结果逐条不变；
    - G6：形状合法（无正则、无全通配 `**`、不全局降级验证命令、不删内置探测）。
  - **双轨落地**：
    - **自动写入（`auto-apply`）**：项目级局部规则（`pathClass` / `verifyCommand` / `probeCommand` / `runnerCoverage` / `fileDependency`），通过 G1/G2/G5/G6，且有强反馈（`feedback`）或 ≥2 条跨会话误报证据，未在 30 天撤销冷却期，且不与用户规则冲突 → 自动写入项目规则文件与 `history.jsonl`，立即生效。
    - **待采纳建议（`suggestion`）**：高影响或单会话样本规则（`projectMode` 切换、全局提升、收紧型规则、或只有模型上下文线索/单次样本的候选）→ 写入 `v3/learn/candidates.json` 的 `status: 'suggestion'`，在面板显示，用户一键采纳（`acceptSuggestion`）或忽略（`dismissSuggestion`）。
- **预算、水位、锁与解绑 Mem0**：
  - 预算默认：每批 ≤8 锚 / ≤12k 输入 token；每次整理 ≤5 批 / ≤60k 输入 / ≤4k 输出；每月 ≤2M token；仅展示 token 数不展示金额；
  - 水位存于 `v3/learn/state.json`，每批完成推进水位；多进程并发用 `v3/learn/run.lock` 互斥；
  - **不硬阻塞于 Mem0**：纯本地会话 + 反馈闭环即可独立运行；若检测到同装 Mem0 且未声明排除 `dsh-slate/`，在设置页学习卡显示一行透明提示，不阻塞运行。

### FR-38：面板与设置页（石墨单色规范）
- 严守 DSH 原生 token 与石墨单色（无绿色、无蓝色、无进度条、无 `word-break: break-all`）。
- **右侧栏项目卡**：标题行右侧增加轻量模式标签/切换按钮（`通用任务` / `代码开发`）；存在学到的规则或待采纳建议时显示精简入口（展开查看 / 一键采纳 / 撤销）。
- **右侧栏提醒记录行**：新增「这条不对」按钮 → 展开理由选择 + 确定性快捷规则按钮（点一下立即生效）。
- **设置页「规则学习」卡**（排在「提醒模型」后）：
  - 总开关（默认关）、跟随 DSH 默认模型说明、频率选择（每天 / 每 3 天 / 每周 / 仅手动）、预算上限显示、上次整理与本月已用 token 数（白名单放行 X4）、`现在整理` 按钮、`先不用学到的规则` 开关、可展开「Slate 学到了什么」（已生效规则 + 撤销/恢复、待采纳建议 + 采纳/忽略、观察中计数、给开发者的问题单复制）。

### FR-39：静态门禁扩展（`X22` – `X24`）
- `X22`：`ctx.llm` / `.stream(` 仅允许出现在 `plugin/src/learn/llm.js`，且调用必须携带 `purpose`、不得传入 `sessionId`。
- `X23`：规则与学习状态写入仅允许落在 `v3/rules/` 或 `v3/learn/`（`src/rules/store.js`、`src/learn/store.js`），严禁写入项目目录。
- `X24`：规则编译器（`src/rules/`）拒绝正则字段与不安全 glob（静态 + 单元测试校验）。

---

## 3. 冻结接口契约（供并行子代理零冲突协作）

### 3.1 新增/扩展快照字段（`snapshot.js`）
- `projects[i]` 新增（均为向后兼容增量字段）：
  ```json
  {
    "mode": "auto",
    "detectedMode": "general",
    "effectiveMode": "general",
    "rulesCount": 2,
    "suggestionsCount": 1,
    "rulesFileError": false
  }
  ```
- `settings` 新增：
  ```json
  {
    "learn": {
      "enabled": false,
      "frequency": "daily",
      "onSessionEnd": false,
      "disableApplied": false,
      "runInputCap": 60000,
      "runOutputCap": 4000,
      "monthlyCap": 2000000
    }
  }
  ```
- `capabilities` 新增：`learnLlm: boolean`（`ctx.llm` 与默认模型是否就绪）、`mem0ExcludesSlate: boolean | null`。
- 顶层可选摘要 `learnSummary`：`{ lastRun, monthTokens, monthlyCap, appliedCount, suggestionCount, watchingCount, bugCount, running, model }`。

### 3.2 新增 RPC 端点（`POST /api/dsh-slate/rpc`）

| Endpoint | Payload | Return `value` |
|---|---|---|
| `setProjectMode` | `{ projectId, mode: 'auto' \| 'code' \| 'general' }` | `{ projectId, mode, detectedMode, effectiveMode }` |
| `reportWrongReminder` | `{ projectId, sessionId, causeId, reason?, note?, quickRule? }` | `{ closed: boolean, feedbackId: string, appliedRule?: object, quickRules: object[] }` |
| `getQuickRules` | `{ projectId, kind, causeKey?, params? }` | `{ quickRules: object[] }` |
| `applyQuickRule` | `{ projectId, rule }` | `{ rule, version }` |
| `getRules` | `{ projectId? }` | `{ projectId, version, fileError, rules: object[], suggestions: object[], watching: object[], history: object[], bugs: object[] }` |
| `revokeRule` | `{ scope: 'project' \| 'global', projectId?, ruleId }` | `{ ok: true, version }` |
| `restoreRule` | `{ scope: 'project' \| 'global', projectId?, ruleId }` | `{ ok: true, version }` |
| `revertRules` | `{ scope: 'project' \| 'global', projectId?, targetVersion }` | `{ ok: true, version }` |
| `acceptSuggestion` | `{ projectId, candidateId }` | `{ rule, version }` |
| `dismissSuggestion` | `{ projectId, candidateId }` | `{ ok: true }` |
| `learnNow` | `{ projectId? }` | `{ runId, status, applied, suggestions, watching, inputTokens, outputTokens, error? }` |
| `getLearnState` | `{}` | `{ summary, runs, bugs }` |

### 3.3 模块导出契约（Wave 1 → Wave 2）
- `src/project-mode.js`：
  - `CODE_REMIND_KINDS`, `GENERAL_REMIND_KINDS`, `PROJECT_MODES = ['auto', 'code', 'general']`
  - `detectProjectMode(roots: string[]): Promise<'code' | 'general'>`
  - `effectiveProjectMode(manualMode, detectedMode, ruleMode): 'code' | 'general'`
  - `effectiveProjectRemind(globalRemind, effectiveMode): RemindConfig`
- `src/runner-scope.js`：
  - `BUILTIN_RUNNER_COVERS`
  - `runnerCoversPath(runnerSig: string, relPath: string, ruleCheck?: (sig, rel) => boolean | null): boolean`
- `src/files.js`：
  - `NON_CODE_EXT`
  - `classifyPath(rel, isIgnored, ruleClassify?): 'code' | 'doc' | null`
- `src/rules/schema.js`：
  - `RULES_SCHEMA = 'dsh-slate.rules/1'`, `RULE_TYPES`
  - `compileGlob(pattern: string): (rel: string) => boolean`（非法 glob 抛 `Error`）
  - `validateRule(rule, { scope }): { ok: boolean, rule?: object, error?: string }`
  - `validateRulesFile(doc, { scope }): { ok: boolean, rules: object[], invalid: object[], error?: string }`
  - `ruleDedupeKey(rule): string`, `learnedRuleId(rule): string`
- `src/rules/store.js`：
  - `createRulesStore({ dshHome, now })` → `{ readGlobal, readProject, readRepoReadonly, writeRule, disableRule, enableRule, revertTo, readHistory, getLastGood }`
- `src/rules/compiler.js`：
  - `createRuleCompiler({ store, disableLearned })` → `{ compile(projectId, repoRoots), queryFor(projectId), quickRulesForReminder(entry, lang) }`
  - `queryFor(projectId)` 返回同步查询器：`{ classifyCommand(cmd, builtin), classifyPath(rel, builtin), runnerCovers(sig, rel), projectMode(), fileError, rules }`
- `src/learn/llm.js`：
  - `DshLlmError`, `defaultModel(agentDefaultModel)`, `completeLearningJson(services, req)`
- `src/learn/extract.js`：
  - `extractAnchors({ projectId, projectName, sessions, reminderLog, feedback, coldlog, roots, watermarks, maxAnchors })`
  - `verifyMissEvidence(miss, anchorEvents)`
  - `buildLearningPrompt({ projectName, projectMode, toolchain, activeRules, anchors, feedback })`
- `src/learn/replay.js`：
  - `labelReminderEntry(entry, feedbackByCause)` → `'hard-positive' | 'false-alarm' | 'neutral'`（`rerun-pass`/`check-pass` 必为 `'neutral'`）
  - `evaluateCandidate({ candidate, baselineRules, projectId, records, reminderLog, feedback, revokedKeys, userKeys })` → `{ verdict: 'auto-apply' | 'suggestion' | 'watch' | 'reject', reason, replay }`
- `src/learn/store.js`：
  - `createLearnStore({ dshHome, now })` → `{ appendFeedback, readFeedback, readCandidates, saveCandidates, readState, saveState, appendRun, readRuns, appendBugs, readBugs, withRunLock }`

---

## 4. 验收标准（`AC-40` – `AC-52`）

| 编号 | 场景 | 通过标准 | 覆盖 |
|---|---|---|---|
| AC-40 | 通用任务模式自动识别与切换 | 无代码清单的报告目录（含 `.pdf/.png/progress.md`）识别为 `'general'`，关闭 `gap/stale/failing/regress`，保留 `recon/conflict/relay/loop`；有 `package.json`/`pyproject.toml` 识别为 `'code'`；`setProjectMode` 手选持久化且覆盖自动识别 | FR-33 |
| AC-41 | 非代码产物默认不触发 `stale`/`gap` | 修改 `.pdf/.png/.pptx/.docx/.xlsx/.csv/.zip` 默认判为 `'doc'`；`onTurnDiff` 不把验证前生成的 bash 文件和纯删除文件抬成验证后修改；`py_compile` 不因 `.png` 触发 `stale`；B 级脚本（`scripts/build_report.py`）通过后不触发 `stale` | FR-34 |
| AC-42 | 单轮拦截上限 | 同一轮内 4 个不同 runner 同时 `stale`，`onTurnStopping` 仅拦截 1 次，之后放行，不复读收尾 | FR-34 |
| AC-43 | 规则层 6 层合并与只读仓 | 同 id 覆盖、`enabled: false` 关内置、用户压过学习、仓库 `.dsh/slate-rules.json` 只读（SHA-256 不变）、`disableLearned` 生效 | FR-35 |
| AC-44 | 规则降级与安全校验 | 坏 JSON/超限回退上一好版本并标 `fileError`；单条坏规则跳过；拒绝正则、`../`、`/etc/**`、全通配 `pathClass: ["**"]`；500 条规则单次查询 < 0.5 ms | FR-35, X24 |
| AC-45 | 「这条不对」与即时快捷规则 | 点「这条不对」关闭原原因并写入 `feedback.jsonl`；`quickRulesForReminder` 生成具体规则；点选快捷规则当场写入生效，后续同类改动不再误报 | FR-36 |
| AC-46 | 解除 `rerun-pass` 死锁 | 历史上有 3 次 `rerun-pass` + 1 次「这条不对」，候选规则消除这些误报时 G2 通过（不被 `rerun-pass` 否决）；若候选误删 1 条 `rerun-fail` 或 `fixed` 则 G2 拒绝 | FR-37 |
| AC-47 | 双轨落地（自动写入 vs 待采纳建议） | 安全项目局部规则（过 G1/G2/G5/G6 + 有强反馈/跨会话证据）自动写入并记入 `history.jsonl`；`projectMode` / 单样本上下文线索进入 `suggestion`；`acceptSuggestion` 立即生效，`revokeRule` 30 天内不再重学 | FR-37 |
| AC-48 | 学习调用隐私、脱敏与 0 Token | `learnEnabled: false` 时 `ctx.llm` 调用 0 次；开启时请求带 `purpose: 'dsh-slate/rule-learning'` 无 `sessionId`；无 `request/context`、`system/message`、绝对路径、密钥；`assistant/message` 先脱敏再截断末尾 600 字（含跨截断点密钥）；不落盘全文；会话内请求逐字节不变 | FR-37, X22 |
| AC-49 | 成本上限、水位与锁 | 单次/月度 token 超限自动停跑；中途中断重启从水位续跑；并发 `run.lock` 互斥 | FR-37 |
| AC-50 | UI 与石墨单色门禁 | 侧栏项目模式标签/切换、「这条不对」与快捷规则、设置页「规则学习」卡与「Slate 学到了什么」在中英/浅深色下正常渲染，`test:ui-stress` + `dock-ui-test` 全过，X1–X24 全绿，0 浏览器报错 | FR-38, FR-39 |
| AC-51 | 隔离实机：通用报告项目零误报 | 隔离 DSH + 真实 DeepSeek 模型：在模拟 `demo-report` 目录跑 `py_compile` + 生成 `.pdf/.png` + 清理临时文件 → 识别为 `general`、0 条误报、0 次复读拦截、会话 `done` | FR-33, FR-34 |
| AC-52 | 隔离实机：真实 DeepSeek 自学习端到端 | 隔离 DSH + 真实 DeepSeek 模型：开启自学习，针对含误报（含 `rerun-pass` + 「这条不对」）的真实会话触发 `learnNow` → 真实调用模型（带 `purpose` 无 `sessionId`），产出合法规则/建议、落盘、可撤销；`~/.dsh/profiles/{desktop,web}/package.json` 前后 SHA-256 逐字节一致，临时目录清理干净 | FR-36, FR-37 |

---

## 5. 任务拆分与并行波次（严格文件所有权隔离）

| 波次 | 任务 | 可并行 | 独占修改文件 | 依赖 |
|---|---|---|---|---|
| **Wave 1** | **T-A 底座与模式** | 与 T-B、T-C 并行 | `src/files.js`, `src/project-mode.js`, `src/runner-scope.js`, `test/files.test.mjs`, `test/project-mode.test.mjs` | 本 SPEC |
| **Wave 1** | **T-B 规则配置层** | 与 T-A、T-C 并行 | `src/rules/{schema,store,compiler}.js`, `test/rules.test.mjs` | 本 SPEC |
| **Wave 1** | **T-C 学习器内核** | 与 T-A、T-B 并行 | `src/learn/{llm,extract,replay,store}.js`, `test/learn-core.test.mjs` | 本 SPEC |
| **Wave 2** | **T-D 宿主集成与门禁** | 与 T-E 并行 | `src/observer.js`, `src/remind/engine.js`, `src/learn/runner.js`, `src/settings.js`, `lib/config.js`, `cordis.patch.yml`, `src/store.js`, `src/snapshot.js`, `src/rpc.js`, `index.js`, `scripts/remind-gates.mjs`, `scripts/verify.mjs`, `test/engine-02x.test.mjs` | Wave 1 |
| **Wave 2** | **T-E 界面与双语** | 与 T-D 并行 | `src/i18n/{zh,en}.js`, `src/client.js`, `src/ui/{model,sidebar}.js`, `src/settings-page.js`, `src/styles.css`, `test/ui-02x.test.mjs` | Wave 1（按 §3 冻结契约） |
| **Wave 3** | **T-F 汇总、压测与真机实测** | 主控收尾 | `scripts/e2e-02x-general-learning.mjs`, `scripts/ui-stress-test.mjs`（如需增补断言）, `PROGRESS.md`（不提交） | Wave 2 |

---

## 6. 兄弟插件联动确认（DSH-Mem0 M4–M7，2026-12-08）

- **M4 服务形态**：独立新服务 `mem0Recall`（`version: 1`），不动 `mem0Context` v1；优先支持 `oss`（`search: true`），其他后端/关闭时仍注册且 `search: false`。
- **M5 检索方式**：`capabilities().topics === false`；传 `query` 走 FTS5 + 向量混合检索，不传 `query` 按 `updatedAt` 降序返回该 `projectId`（含同项目 `aliases`）近期记忆；3s AbortSignal、`limit ≤ 20`、单条 `≤ 500` 字、合计 `≤ 6000` 字。
- **M6 来源与防洗白**：`capabilities().origin === true`，支持 `'user' | 'extracted' | 'slate' | 'slate-learning' | 'other'` 及 `provenance.purpose` / `provenance.sessionId`；巡检合并继承 `'slate'` / `'slate-learning'`。Slate 读回侧强制忽略 `origin ∈ { 'slate', 'slate-learning' }` 或 `provenance.purpose` 以 `'dsh-slate/'` 开头的条目，并再过一次 `redactBlock`；只凭记忆无会话证据的候选仅进 `suggestion` / `watching`，不自动写入。
- **M7 防自我循环**：已书面确认 Mem0 自动抽取不订阅 `llm/stream`（只读 `session/event`），Slate 会话外 `ctx.llm` 调用（`purpose: 'dsh-slate/rule-learning'`、无 `sessionId`）天然不会进入 Mem0 抽取，且 `mem0Recall.capabilities().excludedPurposes` 固定声明 `['dsh-slate/']`。因此自学习在无 Mem0 或未升级 Mem0 时也可安全独立运行。


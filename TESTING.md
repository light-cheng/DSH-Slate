# 测试基线与隔离验收报告

> **证据区分说明**：本文件严格区分三类证据——**本轮 `v0.2.0` 正式实现的新执行验收结果（`v02-*`）**、**历史已发布正式版本基线（`v0.1.0`–`v0.1.2`：`v1-*` / `v2-*` / `v3-*`）** 与 **早期原型阶段（`prototype-plugin/`）的历史基线**，绝不以旧版或原型结果冒充本轮验收。

## 隔离测试环境规范

正式插件（`plugin/`）的自动化端到端验收通过 `node plugin/scripts/e2e-v02.mjs`（全量 `v0.2.0` `AC-01`–`AC-15`）、`node plugin/scripts/e2e-dsh.mjs` 与 `node plugin/scripts/e2e-autoflow.mjs` 运行，严格遵守以下隔离边界：

- **宿主 CLI**：`/Applications/DeepSeek Harness.app/Contents/Resources/runtime/cli/bin/dsh`（`0.2.2-rc.5`）。
- **独立环境**：每次运行在 `.tmp/e2e-*` 下新建临时 `DSH_HOME`、全新 Profile（`slate-web` 与 `slate-headless`）及临时项目目录（`workspace-empty`、`workspace-bookstore`），通过 `link:` 仅挂载到临时 Profile。
- **零污染约束**：脚本启动前记录 `~/.dsh/profiles/desktop/package.json` 与 `~/.dsh/profiles/web/package.json` 的大小、修改时间与 SHA-256 哈希，结束后核对完全一致（`existingDshUnchanged: true`）。
- **网络与模型**：临时 Web 服务绑定 `127.0.0.1`、随机空闲端口并传 `--no-open`；反向代理测试启动临时本地 `/dsh/` 代理并向 DSH 传入 `--trusted-host <proxy-host:port>`；模型通过进程环境变量注入 `MAGPIE_GATEWAY_KEY` 使用 Magpie 默认 DeepSeek 路由组 `auto/deepseek-v4.1-flash`，凭据不落盘、不输出、不截图。
- **轮次清理**：结束时关闭浏览器、反代与临时 DSH 服务进程，递归删除 `.tmp/e2e-*`。

---

## 本轮 `v0.2.0` 正式实现验收结果（`plugin/` · 新执行）

### 1. 构建、双语/单色门禁、全量单测与打包检查（`cd plugin && npm run verify && npm pack --dry-run`）

- 客户端构建 `lib/client.js` 成功（`166730` bytes），语法解析、发布元数据（`version: "0.2.0"`、`private: false`、`license: MIT`、`keywords` 含 `dsh-plugin`、`publishConfig.access: public`、`cordis.patch.yml` 包名一致）、`icon` / 6 张截图 PNG 幻数、`docs/plugin-page.{en,zh-CN}.md` 无失效相对链接及单色 CSS 校验全部通过。
- 双语词典门禁：`src/i18n/zh.js` 与 `src/i18n/en.js` 共 `200` 个键与全部 `{var}` 占位符 100% 对齐。
- **`51/51` 自动化单元与多进程集成测试（6 个测试套件）全部通过**：
  - `test/domain.test.mjs`（16 项）：空项目零计数、手动覆写锁定与恢复、`FR-05` 证据核对与完成/验收分离、17 项对抗性 FR-05 Shell 防伪用例（省略命令蹭 `pwd`、`; printf`、换行、`||`、无 `pipefail` 管道、`!` 取反、`bash -c` 嵌套、`set -e`/`set +e` 切换、`(...)` 与 `{ ...; }` 分组含重定向、`#` 注释偷渡、`--help` 非执行参数、`cat`/`node -e` 冒充与反向子串绕过）与 4 项合法命令放行（`pytest -v`、引号内 `|`/`;`、`cd ...;`、`set -e`）、稳定问题 ID 与多会话、`ops_bash` / `dsh-ops` 失败与 Windows 匹配、`sanitizeIssueTitle` 前缀清洗与 `P2P` 保护、Schema `v1 → v2` 无损升级、结构化双语 `activityEntries` 与 v1 历史中文动态无损解析、`createTask` / `archiveTask` / `deleteTask`、`recordObservedExecution` / `attachObservedCheck` / `dismissObservedExecution`。
  - `test/i18n-export.test.mjs`（8 项）：185 键对齐、语言标准化与优先级探测、模板插值、中/英 `formatDeliveryMarkdown`（区分实测退出码与人工确认、无总完成度百分比、无本机用户路径泄露）、`lib/client.js` 运行时注入校验。
  - `test/observer.test.mjs`（7 项）：壳命令兴趣过滤、流式/非工具事件 0 写放大、通过/失败/超长输出落盘与掩码跳过、重复 `callId`/已汇报覆盖去重、10 条滑窗淘汰与孤儿日志清理、`pendingCalls` 上限 200 及 `session/disposed` 清理、`{ global: true }` 订阅与异常隔离。
  - `test/prompt-bootstrap.test.mjs`（8 项）：`store.readSync`、`FR-10` 100% 静态 Prompt SHA-256 不变性与工具门控、`project_progress_get` 权威边界与归档过滤、`project_progress_report` 剩余未通过项渲染、双工具注册与销毁、Git/工作区上下文与 Quick Init、`DSH 0.2.2-rc.5` 单一类型 JSON Schema 护栏。
  - `test/rpc.test.mjs`（5 项）：`FR-02` 权威身份拒绝伪造入参、RPC 状态读写与恢复、`FR-11` `getCheckOutput` 越界与跨工作区拒绝、`FR-13`/`FR-14` 任务创建/改名/归档/被动关联与清理、`dispatchFixSession` 网关校验与受控修复提示。
  - `test/store.test.mjs`（7 项）：工作区隔离与软链 `realpath` 规范化、6 进程并发 0 丢更新、`store.mutate` 异常队列健康性、`readOutputArtifact` 正常/截断与穿越拒绝、`pruneUnusedOutputs`、`v1 → v2` 落盘升级、`watchWorkspace` `5000ms` / `1500ms` 动态兜底轮询。
- `npm pack --dry-run` 校验：`lightcheng-dsh-slate-0.2.0.tgz` 仅包含正式生产文件，不含 `.scratch/`、`.tmp/` 或任何凭据。

### 2. 真实 DSH `0.2.2-rc.5` + Magpie（`auto/deepseek-v4.1-flash`）全量 `AC-01`–`AC-15` 隔离验收（`node plugin/scripts/e2e-v02.mjs`）

汇总报告：[v02-e2e-report.json](test-results/v02-e2e-report.json) ｜ 独立完整测试重跑记录：[v02-independent.txt](test-results/v02-independent.txt)（`11/11` 通过）

| 验收编号 | 场景 | 实测结果 | 证据文件 / 截图 |
|---|---|---|---|
| `AC-01` | 空项目真实空状态与工作区隔离 | **PASS**（空会话 `session-9b94f23a...` 零计数、隐藏优先处理与最近通过，与活跃工作区完全隔离） | [v02-e2e-report.json](test-results/v02-e2e-report.json) |
| `AC-02` | 多会话真实项目与权威汇报 | **PASS**（3 个真实会话：`session-10e0cf99...`、`session-77c643f3...`、`session-806c8f47...`；独立重跑订单+自取退出码 `0`，修复前移动端检查退出码 `1`） | [v02-01-en-light.png](previews/v02-01-en-light.png)、[v02-e2e-report.json](test-results/v02-e2e-report.json) |
| `AC-03` | 手动覆写锁定与「恢复会话汇报」 | **PASS**（单项预估锁为 `65%` 且目标锁定后抗拒后续汇报，点击恢复后立即复原至 `100%` 与会话目标） | [v02-e2e-report.json](test-results/v02-e2e-report.json) |
| `AC-04` | 完成与验收失败分离 | **PASS**（标记完成但实测失败的任务计入待验收，绝不计入已验收） | [v02-01-en-light.png](previews/v02-01-en-light.png)、[v02-03-output-viewer.png](previews/v02-03-output-viewer.png) |
| `AC-05` | 跨会话导航与侧栏持久化 | **PASS**（从 `session-10e0cf99...` 跳转至 `session-77c643f3...`，右侧栏保持打开） | [v02-e2e-report.json](test-results/v02-e2e-report.json) |
| `AC-06` | 并行会话、刷新与整服务重启恢复 | **PASS**（并行会话 0 丢更新，`page.reload()` 与完整重启临时 DSH 服务后完整恢复） | [v02-e2e-report.json](test-results/v02-e2e-report.json) |
| `AC-07` | 鉴权、单色、栏宽保持与键盘可达 | **PASS**（未认证 RPC 返回 HTTP `401`；初始栏宽 `420px`，拖宽至 `519px` 跨导航仍保持 `519px`；正文 `14px`、辅助 `12px`；键盘展开及浅/深色单色合规全部通过） | [v02-01-en-light.png](previews/v02-01-en-light.png)、[v02-02-en-dark.png](previews/v02-02-en-dark.png) |
| `AC-08` | 隔离零污染与临时环境清理 | **PASS**（`~/.dsh/profiles/desktop/package.json` `701ffe42...` 与 `web/package.json` `57ab3190...` SHA-256 前后一致，临时 `.tmp/` 目录已清空） | [v02-e2e-report.json](test-results/v02-e2e-report.json) |
| `AC-09` | KV-Cache 静态 Prompt 与 `project_progress_get` | **PASS**（4 次 `revision` 变更期间 Prompt 文本 SHA-256 恒为 `fa1be5755145241ad19a22e39924f00aae2a81a21755df0488bfba06e61e6c14`；续接会话 `session-a0febb58...` 调用 `project_progress_get` 1 次、`project_progress_report` 1 次，准确复用 `task-a520446640`，重复任务 `0`） | [v02-e2e-report.json](test-results/v02-e2e-report.json) |
| `AC-10` | 完整测试输出查看器与路径安全 | **PASS**（失败检查展示 `2376` 字符、被动实测展示 `49931` 字符、剪贴板复制与 `64 KiB` 截断提示均通过；`state.json` 摘要最大 `53` 字符无正文落库；目录穿越与跨工作区请求均返回 `slate/output-not-found`） | [v02-03-output-viewer.png](previews/v02-03-output-viewer.png) |
| `AC-11` | `/dsh/` 反代子路径与零轮询 SSE | **PASS**（`/dsh/` 前缀下 RPC `200`×3、SSE `200`×2、404 次数 `0`、裸根路径命中 `0`；SSE 稳定 10s 额外 `getState` 轮询 `0` 次；断线降级轮询 `1` 次；重连后 6s 恢复 `0` 次） | [v02-e2e-report.json](test-results/v02-e2e-report.json) |
| `AC-12` | 被动实测感知与实时运行态 | **PASS**（活跃任务实测展示 `Running` 并在结束后消退；未汇报命令 `sleep 3 && node --test test/shipping.test.js` 被被动捕获，一键关联后生成 `chk-0233afde57` 且 `verifiedBy: 'evidence'`） | [v02-04-observed-and-cockpit.png](previews/v02-04-observed-and-cockpit.png) |
| `AC-13` | 侧栏行动闭环（手动建卡/一键修复/折叠/归档） | **PASS**（手动创建 `task-a82fd03281` 并由真实会话 `session-9b08a238...` 认领；点击失败项「新建会话修复」触发 `session-790565ec...` 修复 `iss-mobile-760px`，独立重跑全套 `11/11` 测试退出码 `0`；≥3 条已验收自动折叠、筛选栏、归档/取消归档均通过） | [v02-04-observed-and-cockpit.png](previews/v02-04-observed-and-cockpit.png)、[v02-05-zh-light.png](previews/v02-05-zh-light.png)、[v02-independent.txt](test-results/v02-independent.txt) |
| `AC-14` | 中英双语完整性与浅深色单色合规 | **PASS**（200 键 100% 对齐，英文浅/深色与中文浅/深色 4 组实测截图无硬编码混杂、含最近动态全双语化、无蓝/绿违规，浏览器 `pageerror`/`console.error` 均为 `0`） | [v02-01-en-light.png](previews/v02-01-en-light.png)、[v02-02-en-dark.png](previews/v02-02-en-dark.png)、[v02-05-zh-light.png](previews/v02-05-zh-light.png)、[v02-06-zh-dark.png](previews/v02-06-zh-dark.png) |
| `AC-15` | Markdown 交付摘要导出 | **PASS**（中/英导出均准确区分实测退出码 0 证据与人工确认、列出未解与已解问题，无总完成度百分比，无本机用户绝对路径泄露） | [v02-e2e-report.json](test-results/v02-e2e-report.json) |
| `AC-16` | 升版打包、文档同步与仅本地提交门禁 | **PASS**（`plugin/package.json` 升至 `0.2.0`，`npm run verify` `51/51` 与 `npm pack --dry-run` 全绿，文档与截图清单已同步，仅执行本地 `git commit` 无任何远端推送/发布） | `plugin/package.json`、本地 Git 提交 |

### 3. 独立 Codex（`gpt-6.1-terra` · `high`）Tarball 全新安装三轮审计与 `v0.1.2 → v0.2.0` 原地升级验证（新执行）

- **真实 Tarball 全新安装**（非 `link:`）：将 `npm pack --ignore-scripts` 产出的 `lightcheng-dsh-slate-0.2.0.tgz`（`39` 个文件）通过 `dsh plugin --profile qa-final-web add <tgz>` 全新安装至独立临时 `DSH_HOME`，DSH Web 启动插件激活警告 `0`，未认证 RPC 返回 HTTP `401`。
- **前两轮发现并已闭环修复的缺陷**：
  1. `FR-05` 省略 `command` 时误匹配最近 `pwd` 命令（P1）→ `evidence.js` 对 `state: 'passed'` 强制要求非空命令。
  2. `FR-05` 复合命令掩盖失败、子 Shell/花括号分组、`set -e`/`set +e` 切换、`#` 注释偷渡及 `--help` 非执行参数（P1）→ `evidence.js` 引入引号感知词法分析器、双向 `errexit`/`pipefail` 状态机、递归分组解析与非执行参数拦截。
  3. 英文界面最近动态显示插件生成的中文操作文本（P2）→ `domain.js` 落盘结构化 `activityEntries` 并无损解析 v1 历史中文动态，`zh.js`/`en.js` 扩至 `200` 键。
- **第三轮终局复测结果**：**0 个 P0 / P1 / P2 产品缺陷**；9 种失败掩盖命令、4 种注释/非测试冒充、省略命令均降级 `todo`；5 类合法命令（`&&`、`cd ...;`、`set -e`、`pytest -v`、引号内 `|`/`;`）均认证通过；`/dsh/` 反代 404 为 `0` 且 10s 稳态 SSE 轮询 `0` 次；真实 Magpie 会话被动观察关联、`project_progress_get` 无 ID 续接、中英含未解问题导出、浅/深色 `14px` 单色与 `0` 浏览器错误全部 PASS；`~/.dsh` 两个既有 Profile 校验和纳秒级一致。
- **真实 `v0.1.2 → v0.2.0` 原地升级实机验证（全隔离 `TMPDIR`/`PNPM_STORE_DIR`/`DSH_HOME`）**：先从 `origin/main` 打包并安装真实 `0.1.2` tarball，调用其 `store.js`/`domain.js` 生成真实 `schemaVersion: 1` 持久化数据（含中文历史动态、锁定目标、通过/失败检查与未解/已解问题），再原地执行 `dsh plugin add lightcheng-dsh-slate-0.2.0.tgz` 升级并在 Playwright 英文界面中验证：`0` 激活警告、`0` 浏览器错误、4 条 v1 中文动态全部渲染为规范英文（`leakedCjkCount: 0`）、触发 `+ New task` 后磁盘无损升级至 `schemaVersion: 2` 且原任务/检查/问题完整保留，临时目录清空且原 `~/.dsh` 一致。

---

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

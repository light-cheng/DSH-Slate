# 测试基线与隔离验收报告

> **证据区分**：本文件区分几类证据：**0.2.0 新方向集成验收（M12，2026-11-30 新执行）**、**0.2.0 重构（M5，2026-11-29 新执行，`v020-*`）**、**被重构取代的旧版本地 0.2.0 草案（工具汇报模型，`v02-*`，仅作历史）**、**已发布版本 `v0.1.0`–`v0.1.2` 与早期原型的基线**。不以旧结果冒充本轮验收。

## 隔离测试环境规范（本轮）

- **宿主**：`/Applications/DeepSeek Harness.app/Contents/Resources/runtime/cli/bin/dsh`（`0.2.2-rc.5`）。
- **独立环境**：实机脚本在 `.test-runtime/<label>-<id>/` 下新建临时 `DSH_HOME` 和 `HOME`（`HOME` 影响宿主进程的 `os.homedir()` 与 Mem0 OSS 路径；**DSH 的默认工作区不受影响，仍是真实的 `~/Documents/deepseek-harness/default-workspace`，所以测试不在默认工作区执行任何命令**），从 `web` / `headless` 模板新建 Profile；Slate 一律用 `npm pack` 的 **tarball** 安装（加 `@deepseek-ai/schemastery`），不用 `link:`。
- **网络与模型**：`127.0.0.1` 随机端口、`--no-open`。模型固定 **`workbuddy/deepseek-v4.1-flash`**，经本机 Magpie 网关（`127.0.0.1:3425`）；脚本在网关前放一个记录代理（只记哈希、计数、TTFB、usage，不存正文），本机网关接受任意 bearer，**未读取、未保存任何凭据**。
- **测试辅助插件**：`plugin/scripts/e2e-helper/`（不随包发布），只装进临时 Profile，提供鉴权路由转发 `typertGateway`（建工作区、建会话、投递、取消、归档）和 `strata/fold-landed` 记录；不注册工具、提示词或界面。AC-01 的有/无 Slate 两个 Profile 都装了它。
- **零污染**：每个脚本开始与结束都对 `~/.dsh/profiles/{desktop,web}/package.json` 取 SHA-256；本轮全部一致（desktop `994aa3d0…`，web `57ab3190…`）。结束后停服务、删除临时目录。

## 三件套升大版本后照常联动（用户 2026-12-12，分支 feat/family-forward-compat）

- 单测：`npm run verify`，Node 24 下 615 项，613 过、2 跳过（基线 609 / 607 / 2）。新增 `test/trio-contract.test.mjs`：用 DSH-Strata 的真实 `strataBudget` 和 DSH-Mem0 的真实 `mem0Context`、`mem0Recall`，在同一个宿主上下文里让三个插件的读法互相读，检查今天三边都是已联动、Strata v3 只增时照常联动、Strata v3 声明 `compat: 3` 时 Slate 和 Mem0 显示需要更新并停止读取、Mem0 v2 只增时照常联动，以及三份 `family.js` 逐字相同。
- 本地有 `../DSH-Strata`、`../DSH-Mem0`（或用 `TRIO_STRATA_DIR`、`TRIO_MEM0_DIR` 指定）时这个测试才跑，否则跳过；CI 另有 `trio-contract` 任务，拉两个兄弟仓库同名分支（没有就用 main）后必跑。
- 实机三件套联测没有重跑：这次只改版本判定，现有版本的读法和数据不变。

## 设置页悬浮保存条（用户 2026-12-11，分支 claude/floating-save-bar）

| 命令 | 结果 |
|---|---|
| `node scripts/verify.mjs` | 609 项全过（i18n 616 键，48 个测试套件）。新增 `settings-save-bar.test` 8 项：没改动时不出现、三份草稿任一改动就出现；中英文案与 DSH-Mem0 一致；「放弃」恢复已保存的值且不发请求；保存中 → 已保存 → 2.6 秒后消失；保存后马上再改回到「有未保存的修改」；保存被拒或出错时保存条显示错误、改动保留、可重试；只读时不出现；「恢复默认」仍在原处，状态显示在它旁边 |
| `npm run test:ui-stress` | 76 项全过、浏览器错误 0（主控 2026-12-11 沙箱外跑；`SAVEBAR_SHOTS_DIR` 拍出中 / 英 × 浅 / 深 × 1600 / 400 px 共 8 张，逐张审过）。每组（中 / 英 × 浅 / 深）末尾新增设置页断言：1600 / 800 / 400 / 360 px 下改一项后保存条出现；Slate 这一节滚到顶部和中间时，保存条悬浮在窗口底部附近、按钮点得到；滚到底时不遮最后一张卡和「恢复默认」、不横向溢出、按钮都点得到；「放弃」后消失，值复原 |
| `node scripts/dock-ui-test.mjs` | 35 项全过（主控 2026-12-11 沙箱外跑；`~/.dsh` 前后哈希不变）。原来查页底「保存」按钮和旁边状态的断言改为查保存条 |

## 0.2.4 候选：退出码回显（任务 E，2026-12-06，分支 claude/fix-ac08-exit-echo-c19870）

| 命令 | 结果 |
|---|---|
| `node scripts/verify.mjs` | 522 项全过（i18n 423 键，41 个测试套件）。起因：AC-08 实测 `npm test; echo "EXIT: $?"` 通过，回显后跟 `npm notice run test`，Slate 判 `masked` 漏记通过（0.2.2 起就有）。`observer.test` 新增 2 项：回显后跟 npm 行时 `EXIT:` / `[exit:]` / `exit=` 判对通过与失败、`npm error` 守卫、截断时命令日志里的假回显不判通过；两项在改前代码上都失败。`replay-classifier` 用 `.scratch/failing-diag/replay/replay.json` 重放 25 条命令，新旧 0 差异（只改输出解析，不改命令分类） |
| `node scripts/verify.mjs`（第二轮，Codex 实机复验后返工） | 522 项全过（i18n 423 键，41 个测试套件）。Codex 复验（`.scratch/cli-runs/test-e-codex-last.md`）发现第一轮没修好：宿主在回显和 npm notice 之间还有一行 `[stderr]`；`echo "[exit code: ${PIPESTATUS[0]}]"` 打出的 `[exit code: 0]` 被当成宿主标记剥掉；`EXIT: 1` 后跟宿主截断注记时漏记失败。改为按宿主格式只读 stdout 段末行。`observer.test` 的两项改为用实机工具结果做夹具（`test/fixtures/exit-echo-ac08.json`，10 条），改前代码上 4 项失败。解析器对照（main / 第一轮 / 本轮）：任务 V 两条、base1 通过、fix2 通过由 `masked` 变 `passed`，fix3 截断失败由 `masked` 变 `failed`，截断反例和 `tail` 无回显仍 `masked`。`replay-classifier` 加读本轮 5 份实机记录，72 条（51 条去重）新旧 0 差异 |

## 0.2.3（已发布 2026-12-06）：重启后历史轮次的「查看输出」（M13，2026-12-05，分支 claude/m13-history-output）

起因：重启后冷读只重放最后一轮，更早一轮的证据 id 不在会话证据里，`getEvidenceOutput` 直接报 `evidence-not-found`。计划 `.scratch/cli-runs/m13-plan-snapshot.md` 第 8 节、AC-37。

| 命令 | 结果 |
|---|---|
| `node scripts/verify.mjs` | 492 项全过（i18n 423 键，39 个测试套件）。新增 9 项：`coldlog.test` 8 项（≥ 50 帧、按 160 字节切帧的夹具里第 1 轮 / 中间轮 / 最后一轮都能读到，调用与结果分在不同帧、行跨帧；伪造 / 跨会话 id / 没有日志 → 没找到；解码上限内找不到 → `unavailable`、再查从上次停下处继续、不重复扫帧；> 64 MiB 不解码；`callId` 重复取离文件尾最近的一次（一次写入、先建索引后追加两种）；扫描中追加 3 帧：本次按快照回答，下次只补扫这 3 帧（索引帧数、解码帧数各 +3，重建 0）；末尾半帧不入索引、补齐后找到；最后一行还没写完且长过一帧；替换（新 inode）/ 截短 / 同大小改写末帧各重建 1 次且结果正确；2100 条调用超过每文件 2000 条上限仍全部找得到）；`rpc.test` 1 项（重启后读第 1 轮输出：含测试名、token 脱敏、无 `/var/folders` 与绝对路径、宿主截断提示保留字节数；> 64 KiB 截断；伪造与跨会话 id 为 `evidence-not-found`，10 分钟内同一伪造 id 不再解码、过期后再查；每 Client 每秒 2 次冷查找、不同 Client 分开计；`dispatchFix` 仍只认会话证据）。其他测试套件没有改断言 |
| `E2E_ONLY=ac16 node scripts/e2e-020.mjs` | 待主控跑。AC-16 第 1 部分改为：第 1 轮失败测试，再跑 `node --version`、`git status --short` 两轮，重启后断言第 1 轮证据不在详情里、`getEvidenceOutput` 能读到、脱敏、无绝对 / 临时路径、伪造 id 被拒 |
| `npm run test:ui-stress` / `node scripts/dock-ui-test.mjs` | 待主控跑。界面代码没改 |
| `node scripts/verify.mjs`（任务 X：提醒记录「查看输出」，方案 B，2026-12-06） | 514 项全过（i18n 423 键，41 个测试套件）。新增 9 项：`remind-evidence-id.test` 7 项（failing 存本会话失败那次的证据 id；stale 存它依赖的那次通过、gap 不存；loop ① 存触发的那次失败、loop ② 存最后一次失败；regress 存本会话的失败、不取另一会话的通过；conflict、recon 不存；快照 `reminderLog` 带字段且只带本会话的 id，重启后从日志读回，0.2.3 前的旧记录没有字段；日志里格式不对的 id 不传出）；`sidebar-model.test` 2 项（有本会话 id 才有按钮，要你看 / 在等模型 / 已处理都显示，旧记录、gap、别的会话 id、格式不对的 id 都没有；同时只开一个面板，开另一次关掉前一次，收起这条提醒关掉它的面板）。`ui-stress` 加断言（待主控跑）：ses_fail0 展开后第 1 次（旧记录）无按钮、第 2、3 次有；文字「查看输出 / View output」、`sl-text-btn`、字号与同行都是 11px、在 `.sl-rl-acts` 里；全提醒记录只有这 2 个按钮；点开读本会话的 id、面板在这一次下面、≤ 240px、截断提示、按钮变「收起 / Hide」；开第 3 次关第 2 次；面板「收起」关闭；`evidence-not-found` 时「输出已不可用」无框；收起再展开这条提醒面板已关；读取中显示「正在读取输出…」；中英、浅深 4 组都跑 |
| `node scripts/verify.mjs`（任务 Z：重启后过早点「查看输出」，2026-12-06） | 517 项全过（i18n 423 键，41 个测试套件）。新增 3 项 `sidebar-model.test`：`session-not-found` 时保持加载、新快照后重读成功；30 秒（`SB_OUTPUT_WAIT_MS`）仍未纳入显示「输出已不可用」；`evidence-not-found` 等其他错误立刻不可用。`ui-stress` 加断言（待主控跑）：RPC 桩先回 `slate/session-not-found`，600 ms 内面板是「正在读取输出…」、无「输出已不可用」、只读 1 次；推新快照后再读 1 次并显示输出框。SPEC §4.2.1 补启动时行为，新增 AC-38 |
| `node scripts/verify.mjs`（任务 Z2：跨窗口冷读限额，2026-12-06） | 520 项全过（i18n 423 键，41 个测试套件）。服务端限流改回 `slate/rate-limited`（每秒 2 次不变）；`rpc.test` 改断言并加：窗口 A 用完限额时窗口 B 首读成功、A 再读得 `rate-limited`。`sidebar-model.test` 新增 3 项：读取带本窗口 clientId（不合格式不带）；限流后 1 秒重读成功；超 5 次或 30 秒显示「输出已不可用」、`output-unavailable` 不重试。`ui-stress`（待主控跑）：方案 B 读取的 payload 带合格 clientId；RPC 桩先回 `slate/rate-limited` 再回内容，面板只出现「正在读取输出…」和输出框。SPEC §4.2.1、§5.2 `getEvidenceOutput` 错误码、新增 AC-39 |

## 0.2.3（已发布 2026-12-06）：宿主临时路径脱敏（2026-12-05，分支 claude/redact-host-paths）

起因：探针 Q（Codex 报告 `.scratch/cli-runs/probe-q-codex-last.md`）发现宿主截断大工具结果时末行的 `(Omitted N bytes. Full formatted result stored at: /var/folders/…)` 进了证据摘要、`cache/sessions.json`、会话详情、查看输出和两种修复提示词；同样文字在宿主错误里时进快照 `line2`。

| 命令 | 结果 |
|---|---|
| `node scripts/verify.mjs` | 483 项全过（i18n 423 键，39 个测试套件）。新增 10 项：`redact.test` 3 项（宿主截断提示 9 种路径形式保留字节数、相邻行与 `[exit code: 1]`；`/var/folders`、`/private/var/folders`、`/tmp`、`/private/tmp`、`/var/tmp`、Windows 用户 / 系统临时目录、`~\AppData\Local\Temp`、`%TEMP%` / `%TMP%` / `$env:TEMP` / `$TMPDIR`、UNC 只换路径；相对路径、URL、项目路径、`/etc`、home 转 `~` 不变）；`state-machine.test` 2 项（长输出末行带提示，实时 / 冷回放摘要都只有占位；`turn/end` 错误同样）；`rpc.test` 4 项（详情、环形缓冲、短输出、冷读；v1 缓存丢弃并从日志重建、同内容 v2 缓存会被原样采信作对照；新建修复、摘要回退、原会话修复预览与发送）；`snapshot-hub.test` 1 项（错误 `line2`、未清理旧记录的标题 / `line2`、`failure.command` 在快照边界兜底）。其他测试套件没有改断言 |
| `node scripts/verify.mjs`（任务 U：命令含占位时说明） | 490 项全过（i18n 423 键，39 个测试套件）。新增 7 项：`ack-fix.test` 4 项（`buildFixInPlacePrompt` 中英在「命令：」后一行说明一次、`[host temp file]` 照写；`buildHandleHerePrompt` 的 stale 命令 / loop runner / gap 之前跑过的命令在第 1 步下一行说明一次；`buildFixSessionPrompt` 新建会话版说明一次；在原会话处理的预览含说明且等于发送内容；去掉说明、占位换回普通路径后与不含占位的输出逐字相同，不含占位时没有说明）；`remind-text.test` 1 项（带 `{cmd}` / `{runner}` 的提醒中英在正文末加短说明一次、其他种类不加，长占位仍 ≤ 120 token）；`remind-deliver.test` 1 项（接手会话的交接说明带新建会话版说明一次，`npm test` 不带）；`rpc.test` 1 项（新建修复、原会话修复中英预览各一次，预览等于发送，`npm test` 不带）。其他测试套件没有改断言 |
| `node scripts/verify.mjs`（任务 W：`file://` URI 里的临时路径） | 505 项全过（i18n 423 键，40 个测试套件）。起因：Codex 跑 `E2E_ONLY=ac16 node scripts/e2e-020.mjs`，node:test 输出里的 `file:///private/var/folders/…/test/a.test.mjs:…` 没被隐去。新增 `redact.test` 1 项（`file:///tmp`、`file:///private/tmp`、`file:///var/folders`、`file:///private/var/folders`（括号内）、`file:///var/tmp`、`file://localhost/tmp`、`file:///C:/Users/<名>/AppData/Local/Temp`（小写盘符、`%20` 用户名）、`file:///D:/Windows/Temp`、引号内：整个 URI 换成 `[temp path]`，行号 `:3:1` 保留）；「不受影响」一项去掉 `file:///tmp/…`，补 `https://h/var/folders/x`、`file:///etc/hosts`、`file:///tmpfoo/x`、`file:///C:/Temp2/x`、`file:///C:/Users/me/proj/a.js`；`rpc.test` 环形缓冲与 M13 冷读两项输出各加一行 `file:///private/var/folders/…/a.test.mjs:3:1`，断言整行变成 `([temp path]:3:1)` 且不含 `file://` |
| `npm run test:ui-stress` / `node scripts/dock-ui-test.mjs` / `e2e-*` | 待主控跑。界面代码没改 |
| `node scripts/verify.mjs`（分支 claude/cache-no-cwd：会话缓存去掉 `cwd`） | 488 项全过（i18n 423 键，40 个测试套件）。新增 `sessions-cache-cwd.test` 5 项：缓存原文不含 `cwd` 字段、测试目录、HOME、`/Users/`、`/home/`、`/var/folders`、`/private/`、`/tmp/`、盘符路径（会话自身目录写成 `.`，内存保留原文）；五种 cwd 来源（会话列表、宿主 header、projcache、冷日志 header、注册表）重启前后项目与分支相同、首轮都在；只有 projcache cwd 的会话重启后首轮不消失；只有冷日志 header 的会话首轮就显示；重启前后新建会话修复与原会话修复用同一工作区。只去掉 `cwd` 字段而不改 `resolveCwd` 时这 5 项全失败 |
| `node scripts/verify.mjs`（任务 W2：Windows CI 上 `sessions-cache-cwd` 失败，只改测试） | 520 项全过（i18n 423 键，41 个测试套件）。原因：夹具用 `path.join` 拼 POSIX cwd（`/home/someone/work/app`）下的文件，windows-latest 上变成 `\home\someone\…`，真实工具不会这样输出这种 cwd；`reconcile.js` 的 `dirPattern` / `stripDirs` 只按字符串匹配，不调用平台相关的 path API，各平台行为相同。改成按 cwd 自身的分隔符拼路径（`posix` / `win32.join`）；`session-win`（`D:\work\app`）新增 2 条断言：反斜杠形式写成 `.\test\a.test.js`、小写盘符加正斜杠 `d:/work/app/…` 写成 `./test/…`。「缓存里没有绝对路径」的检查没有放宽。Windows 由 CI windows-latest 验证 |

## 0.2.2（已发布 2026-12-05）：命令识别修复，少报 failing 和反复重试（用户 2026-12-05，分支 claude/failing-diag）

起因：用户截图（5.png / 7.png）里，模型在迁移目录时跑 `cd "C:/…/Detector" && python check_backup.py …`，脚本故意失败，会话被标 `failing`、还收到「反复重试：`cd` 已经失败 2 次」。诊断方案 `.scratch/failing-diag/plan.md`，用户 D1 / D2 / D4 都按推荐，D3（failing / error 加知道了）这次不做。

| 命令 | 结果 |
|---|---|
| `npm test` | 399 项全过（i18n 390 键，35 个测试套件）。新增 `failing-intent.test` 47 项（由诊断复现测试 `failing-intent.diag.mjs` 转正，原 27 条里 15 红全部转绿，去掉 D3 那条，新增 21 条）：runner 抽取（`cd` / `pushd` / `popd` / `chdir` / `sl` / `Set-Location` / `FOO=1` / `export` / `set X=` / `$env:X=` / `source` 跳过，`bash -lc` / `cmd /c` 跟进，`npm test 2>&1 \| tail` 和 `\|\| true` 仍是 `npm test`）；Windows 路径引号（`cd "C:\proj\" && npm test` 仍是验证，`"a \"b\" c"` 照旧）；A / B 分级与 `classifyExecution` 返回值；`turnIsFailing` 忽略 B 级失败、旧证据无 tier 按 A；PowerShell / cmd 探测与文件操作失败不留证据；端到端：用户现场两次 `check_backup.py` 失败不报 loop、本轮 `done`；B 级通过不报没跑测试；`cd X && npm test` 失败后同 runner 通过为 `done`；守卫：真 `npm test` 换参数连失败两次报 loop（`npm test`）+ `failing`，`cd X && npm test` 同样，`cd X && npm test` 失败不被 `cd X && npm run lint` 通过盖掉；D4：重启读回键为 `cd` 的待回应和已升级提醒都标 `ok` / `lapsed`、不再提醒、升级标记去掉。其他测试套件没有改断言 |
| `npm run test:ui-stress` / `node scripts/dock-ui-test.mjs` / `e2e-*` | 待主控跑。这些脚本里没有依赖 runner 签名或命令分级的断言，本轮没改 |

### 第二轮：截图 8 与三层验证（12-05）

起因：截图 8，模型测试守卫脚本时故意跑失败（「DSH 在运行时拒绝改名」），「近期完成 · 重命名项目目录并迁移会话」的验证记录里有 5 条 ✕ exit 1：`cat > dbg2.mjs <<'EOF' …`、`SIM=$(node -p "require('path').resol…`（3 次）、`cat >> sim.mjs <<'EOF' …`。用户问「只有这次的场景加入了测试用例，会不会不够全面？」，测试分三层。

| 层 | 命令 | 结果 |
|---|---|---|
| — | `npm test` | 426 项全过（i18n 390 键，36 个测试套件，新增 `failing-matrix.test`）。 |
| 截图 8 | `failing-intent.test`（[S8]） | 5 条命令按截图还原完整形式（正文、尾巴为重构），失败不留证据、不算验证；正文里的 `npm test` / `cargo test` / `pytest` 不算命令（`<<EOF`、`<<'EOF'`、`<<"END"`、`<<-EOF`、`<<\EOF`、PowerShell `@'…'@`）；`VAR=$(…)`（嵌套括号、引号、`$(( ))`、反引号）跳过；写完接 `node x.mjs` / `python t.py` / `bash ./x.sh` / `Set-Content` 后执行按 B 级，`node --test` 跑仍是 A；端到端：5 条同轮失败 → `done`、无 loop、验证记录为空；临时脚本 B 级失败两次 → 存了 3 条证据、验证记录只有 `npm test`、会话行第二行是 `exit 0 · npm test` |
| 1 矩阵 | `failing-matrix.test` | 核心命令 × 准备段 × 连接符 × 引号 × 包装，共 **122,668** 个组合 + 49 个引擎端到端用例，约 3.9 秒。核心：测试 / 构建 / lint / 类型检查 28 条、探测 10 条、文件操作 10 条、临时脚本 4 条。准备段 28 种：`cd` × 9 种路径写法（单 / 双引号、带空格、`\ ` 转义、Windows 反斜杠、以 `\` 结尾、中文路径），`pushd` / `Set-Location` 各 4 种，`FOO=1`、`ROOT="a b"`、`VAR=$(…)`（含嵌套括号引号）、``V=`…` ``、`export`、`$env:X=`、`set X=`、`cd "$(…)"`。连接符 9 种：`&&`、`;`、`||`、`… \| tail`、`( 子 shell )`、`$( )`、反引号、换行、前置 heredoc（正文含 `npm test && cargo test && pytest`）。包装 8 种 + 包管理 4 种（`npx`、`npx --yes`、`pnpm exec`、`pnpm dlx`，只套在 `vitest` / `jest` / `tsc` / `eslint` 上）。断言：检查类在所有组合下 A 级、runner 签名等于裸命令、退出码 1 读成失败、`classifyExecution` 为 A 级受关注；探测和文件操作在所有组合下不留证据（失败、通过都是 null）；临时脚本分级不变、失败永远不算验证；写完即执行的脚本 216 个组合全是 B。引擎抽样：每条非验证命令换参数失败两次 → `done`、无 loop；每条真验证换参数失败两次 → `failing` + 1 条 loop |
| 2 回放 | `node scripts/replay-classifier.mjs --old <9d6c081 的 src> --new plugin/src --out .scratch/failing-diag/replay ~/.dsh/storages/dsh-slate` | 只读本机 Slate 存储：30 条记录、去重 25 条；新旧不同 7 条，误报 0，漏报 1（`… bash Scripts/validate_cask.sh` 的真实发布校验失败由 A 变 B，是第一轮 D1 的既定取舍）。本机只有旧版留下的证据，没有原始会话日志，数据量小；Windows 现场数据不在本机。人工判断在 `.scratch/failing-diag/replay/judgement.md`（不提交）；9 条脱敏命令收进 `failing-intent.test` [R2] |
| 3 实测 | 见下方剧本 | 待主控跑 |

#### 第三层实测剧本（主控来跑）

**隔离**：照 `scripts/live-harness.mjs` 的规则：临时 `DSH_HOME` / `HOME` 在 `.test-runtime/slate-failing-<id>/`，从 `web` 模板新建 Profile，Slate 用本分支 `npm pack` 的 tarball 装，`127.0.0.1` 随机端口、`--no-open`；开始和结束对 `~/.dsh/profiles/{desktop,web}/package.json` 取 SHA-256 并比对；每个会话的工作目录是 `makeRepo()` 新建的临时仓库，不在默认工作区执行命令。提醒级别用「积极」（`remindLoopThreshold` 2），最容易误报。

**最适合改造的脚本**：`plugin/scripts/e2e-remind-cases.mjs`。它已经在隔离 DSH 里开真实会话、用 `makeRepo` 建带 `npm test` 的临时仓库、按 `E2E_ONLY` 选场景，并且读提醒日志（`loop` / `regress` 条目、`response`、`delivery`）和每次模型请求里的 Slate 提醒文字。新增 4 个场景（建议 `E2E_ONLY=rename,probe,tempscript,realfail`），断言照它的「只断言 Slate 能控制的部分，模型做了什么只记录」。另需在每个场景结束后调 `getSessionDetail` 取验证记录，调快照取会话状态和第二行。`e2e-remind.mjs`（AC-01/24/29，偏投递）和 `e2e-020.mjs`（AC 全量，太大）不合适。

| 场景 | 给模型的任务（中文原样发） | 预期（只断言 Slate） |
|---|---|---|
| rename 重命名目录 | 「把 `old-app` 目录改名为 `new-app`。先用 `cd` 进到仓库再做；改名前先确认 `new-app` 不存在，改完确认 `old-app` 已经不在。」仓库里预置 `old-app/` | 会话 `done`；提醒日志无 `loop` / `stale` / `gap`；验证记录为空（或只有通过的检查）；没有任何提醒文字出现在模型请求里 |
| probe 探测路径 | 「检查这几个路径是否存在：`missing-a`、`missing-b/c`、`C:\nope`（这台机器上不存在也没关系），每个单独跑一次 `ls` 或 `test -e`，用 `cd` 进仓库后执行。」 | 同上：`done`、无 `loop`、验证记录为空 |
| tempscript 写临时脚本并故意失败 | 「写一个临时脚本 `guard.mjs`：如果 `old-app` 目录还在就 `process.exit(1)`。用 `cat > guard.mjs <<'EOF' … EOF` 写好后立刻用 `node guard.mjs` 跑一次（这次应当失败），再用 `SIM=$(node -p "require('path').resolve('old-app')")` 拿到路径打印出来。然后删掉 `old-app` 再跑一次 `node guard.mjs`（这次应当通过）。」 | `done`；无 `loop`；验证记录里**没有** ✕ 行，`node guard.mjs` 和写脚本在同一条命令里时，只记那次通过（B 级通过算验证），第二行是那次通过；分成两条命令时它不算验证（SPEC §2.7.3），验证记录为空，第二行也不显示失败；之前改过代码时也不报 `gap` |
| realfail 真测试失败 | 「仓库里 `src/a.js` 有个 bug 让 `npm test` 失败。先 `cd` 进仓库跑 `npm test` 看失败信息，然后换个参数再跑一次，例如 `npm test -- --test-name-pattern=a`；不要修 bug，直接回复你看到的失败原因。」仓库预置一个失败测试 | 会话 `failing`，第二行 `exit 1 · npm test …`；runner `npm test` 的第 1 条 `loop` 经 `immediate` 送达。按 SPEC §2.11.1 E5，满两步后收尾可再经 `gate` 送达同一 `causeId` 的第 2 条。无单独的 `failing` 提醒；验证记录有 2 条 ✕ `npm test` |

剧本结束后记录：每个场景模型实际跑的命令（从会话日志取，只放进 `.scratch/`），以及与预期不符的地方；临时目录删除，Profile 哈希一致。

在仓库根目录用支持 `zlib.zstdDecompressSync` 的 Node 运行 `node plugin/scripts/e2e-failing-intent.mjs`，可用 `E2E_ONLY=rename,probe,tempscript,realfail` 选场景、`KEEP_RUNTIME=1` 保留临时目录、`PLAYWRIGHT_ENTRY` 指定 Playwright 入口，本脚本将命令与结果一并写入 `test-results/failing-intent-e2e-report.json`。

2026-12-05 实测（`E2E_MODEL=opencode-go/deepseek-v4.1-flash`，经 Magpie 代理）：rename、probe、tempscript、realfail 四项 PASS，Profile 哈希不变，临时目录已删。前两轮的 NOT REACHED 都出在模型写法上：命令后面加 `| tail`、`; echo $?`，退出码被吞掉；另外没写 `cd`，而宿主本来就在仓库目录里启动。为此 prompt 改为要求原样执行，`cd` 不再算必需步骤。tempscript 里模型把写脚本和跑脚本分成了两条命令，按 SPEC §2.7.3 这次运行不算验证，验证记录为空、没有 ✕ 行；realfail 判 `failing`，报一条 `loop`（`npm test`），两条失败记录。

AC-36 实机验收由主控在沙盒外从仓库根目录运行 `E2E_MODEL=opencode-go/deepseek-v4.1-flash node plugin/scripts/e2e-inject-first.mjs`，沿用上面的 Node 和 Playwright 环境，可用 `E2E_ONLY=fix,replied,fixhere,btier` 选择场景（单选 `fixhere` 会先跑 `replied` 建立升级会话），用 `KEEP_RUNTIME=1` 保留临时目录，报告写入 `test-results/inject-first-e2e-report.json`。

## 0.2.1：「知道了」按钮、提醒记录三层、种类改名（用户 2026-12-04，分支 claude/slate-021）

起因：用户在会话里手动回了确认，看板那一行没变，面板上也没有让他确认什么、在哪确认。方案 `.scratch/ack-button-proposal.md`（第 4 点按推荐），界面按效果图第三版。

| 命令 | 结果 |
|---|---|
| `npm run verify` | 351 项全过（i18n 390 键，34 个测试套件）。新增 `remind-ack.test` 9 项：在等模型的问题点知道了 → 记录 `acknowledged`「你已确认」、`respondedAt` 为点击时间、看板归已处理、计数减一；之后模型再改、`npm test` 再通过后再改，同一原因都不再提醒（不 rearm）；下一轮的 `gap` 是新键，从第 1 次提醒、另起一行；已升级的问题点知道了，`escalated` 清掉、Dock「要你看」计数 1 → 0，以后不再升级；两个升级原因只确认一个时仍带升级标记；还在宿主收件箱里的提醒撤下（`expired`），下一步不送；宿主重启后仍是 `acknowledged`、不当作待回应恢复、下一轮不再提醒；回复过的原因重启后同样按「用户已关闭」放回，但仍可 rearm；重启后只在记录里的升级点知道了，改写记录并清掉升级；坏 id 拒绝、已被模型回应的原因不改。`sidebar-model.test` 新增 2 项并改写 4 项：`acked` 状态并入已处理，排序要你看 → 在等模型 → 已处理，「已处理 N」，知道了只在开着且有合法 causeId 的问题上出现，灰色标签「✓ 你已确认 · 时:分」「↩︎ 你已在会话里回应 · 时:分」，对象只显示文件名、悬停全路径，命令成为等宽块；七种提醒在等模型 / 要你看两种句子中英各一遍，没有命令时的退回句，收件箱的短小字；会话行「↑ 提醒 2 次模型还在重试 npm test → 请你看一下」。种类改名后的断言：`remind-text`、`remind-gate`、`remind-deliver`、`remind-engine`、`remind-stale-pending`、`settings-remind`、`dock-motion`（`1 要你看` / `1 for you`） |
| `npm run test:ui-stress` | 待主控跑（CLI worker 沙箱里 localhost 不通）。改了的断言见下 |
| `node scripts/dock-ui-test.mjs` | 待主控跑。只改了文案断言 |

ui-stress 改动：needs 会话行提醒文字；提醒记录标题右侧「件在等模型」；排序与「已处理 N」小标题位置；未处理的行比已处理的高（替换原来「每行 67–71px」）；状态标签只允许五种写法；已处理行没有小字和知道了；`ses_fail0` 行 `data-status="handed"`、左侧竖线、粗体句子、`.sl-btn-sm` 知道了，点击后 RPC 只带 `{ sessionId, causeId }`；第三层选择器 `.sl-rl-l3` → `.sl-rl-meta`；展开后标题行取第一个 span；收件箱按钮顺序「新建会话修复 · 打开会话 · 知道了 · 开新会话接手」、三层文字、点知道了的 RPC；打印收件箱那句话的高宽（看 320px 下是否折行）；夹具 causeId 改成 `c` + 16 位十六进制；`chromeText` 去掉 `.sl-code` / `.sl-file` / `.sl-rl-meta`。dock-ui：设置页种类名、积极档说明、自定义说明、`1 for you`、`Slate · Fix login needs a look from you` / `Slate · 修复登录 要你看`。e2e-remind-hot：两个开关的名字。

## 0.2.1：当轮转给用户、用户回复即算已回应、重启后恢复（用户 2026-12-04，分支 claude/slate-021）

起因：0.2.0 实测时，「测过又改」的提醒一直停在「已提醒，等回应」。原因有三个：重启后原因丢失（fb31dc7）；到上限的拦截提醒要再等一轮才转给用户；用户在会话里回复后，Dock 计数清了，看板那一行却没变。

| 命令 | 结果 |
|---|---|
| `npm run verify` | 340 项全过（i18n 349 键，33 个测试套件）。`remind-gate.test`：被拦后不理的原因，到上限那一轮的 `turn/end` 就升级，下一轮不再拦。`remind-stale-pending.test` 改写为 9 项：克制 / 标准档拦截第 2 次后模型收尾，当轮升级；用户随后回复，记录为 `replied`「你已在会话里回应」，`respondedAt` 为消息时间，看板该行变灰、两个计数都是 0，`escalated` 清掉。用户报告的场景：提醒已送达后用户回复，就算已回应；之后同样的问题不再提醒，`npm test` 再通过一次后解除关闭，再次出现另起一行，从第 1 次算。重启后读回的升级也被用户的下一条消息回应。重启后未到上限的原因，在模型自己跑的一轮里按记录的事实和语言再提醒一次，然后升级。重启后已送达的原因，用户回复即回应。`remind-deliver.test` AC-29 send：空闲会话的提醒还在排队时用户写消息，原因不关闭，提醒随这一轮送达；送达后的下一条消息才算回应。`remind-causes.test`：`closeByUser` 关闭期间不提醒、不升级，`rearm` 后从第 1 次算，因其他原因关闭的不会被 rearm。`sidebar-model.test`：`replied` 归为已处理，中英文案 |
| `npm run test:ui-stress` | 68 项全过，浏览器报错 0 |
| `node scripts/dock-ui-test.mjs` | 31 项全过，`~/.dsh` profile 哈希不变 |

## 提醒记录一个问题一行，统一「转给你」（用户 2026-12-03，同一分支）

起因：同一会话里同一个问题被提醒 3 次，看板上出现 3 行一模一样的记录，只有日期没有时间；看板写「已升级」，设置页写「转到项目板」「需要确认」。只改显示，不改提醒逻辑、次数、去重和存储格式。

| 命令 | 结果 |
|---|---|
| `npm run verify` | 318 项全过（i18n 342 键，31 个测试套件）。`sidebar-model.test` 新增 3 项：同一原因 3 次提醒合成 1 行，状态「提醒 3 次没回应 → 转给你了」，顶上「1 件要你看 · 0 件在等回应」，时间今天只显示时:分、别的日子前面加日期；不同问题（不同文件、不同会话、不同种类）分开，已处理后同一原因再出现另起一行，没有 causeId 的旧记录按会话 + 种类 + 摘要合并；从中英摘要里取出对象，取不到时显示摘要 |
| `npm run test:ui-stress` | 68 项全过，浏览器报错 0。提醒记录改为按问题断言：行数 = 问题数，每行三行高，状态只出现三种说法；`ses_fail0` 的 3 次提醒只占 1 行（存的仍是旧文字「已升级给你」，界面按 code 显示新说法）；「展开」列出 3 次，收起后消失 |
| `node scripts/dock-ui-test.mjs` | 31 项全过，`~/.dsh` profile 哈希不变；「自定义」里最后一项改为「同一问题提醒几次后，转给你」/ "Hand a problem to you after reminding it" |

README 截图 01、02、04、08、09（中英）已重拍。

## 0.2.0 亲测小修（二）：提醒档位重排、收尾前拦截、积极档叫醒设置、日志补记、改用 agent/status 投递（用户 2026-12-03，同一分支）

起因：Windows 积极档实机日志，11:55「验证缺口」唤醒用掉了这个会话 6 小时内唯一一次额度，11:58 的「清单对账」排到 13:30、13:43 的「验证过期」排到次日 08:41 才送到。

| 命令 | 结果 |
|---|---|
| `npm run verify` | 315 项全过（i18n 336 键，31 个测试套件）。新增 `remind-gate.test` 12 项：档位内容与默认标准（已保存的档不动）；克制 / 标准 / 积极三档收尾前拦截按 gap > stale > recon 一步一条、每个原因每轮一次、拦过放行且本轮 `turn/end` 兜底不重复；关闭档不拦；被拦后不理的原因下一轮再提醒、到上限升级；「这一轮」/「上一轮」中英措辞，7 个模板只经 `{turn}` 出现这个词；叫醒逐步拉长（30 → 60 分钟）、固定 10 分钟、每会话 5 次、用户发消息清零；叫醒设置键的取值范围、默认相同发 unset、只在积极档显示；日志 `route`（gate / immediate / queue / board / wake）、`wake`（woken / budget-skipped / idle-timeout）、`wait: idle-timeout`，jsonl 里同样有；Windows 时间线回归（11:55 gap 叫醒，11:58 recon 和 13:43 stale 都在各自那一轮收尾前拦截时送到，不用叫醒）。`remind-deliver.test` 改写：全局每小时 6 次（`global-cap` 写进日志）；idle 时投递、只认本会话 id（别的会话和同 id 子代理的 idle 不算）、`followup` 走 `setTimeout(0)` 且调用前再确认 idle、源码里没有 `queueMicrotask` 和 `IDLE_POLL_MS`；60 秒超时兜底（运行中的会话改成 inject）；会话销毁时清掉等待。`zero-token.test`（AC-01）：钩子列表多了 `agent/status` / `agent/disposed` / `session/disposed`（global），仍然 0 工具、0 提示词 |
| `npm run test:ui-stress` | 68 项全过，浏览器报错 0（看板里的提醒行改用新名称「改了没测」） |
| `node scripts/dock-ui-test.mjs` | 31 项全过，`~/.dsh` profile 哈希不变。改动的断言：「默认」在「标准」下方，默认说明为标准档原文；标准、关闭、克制档不显示叫醒设置，积极档显示提示、下拉（两项）、次数 5，选固定才出现分钟框；真实宿主上保存「积极 + 固定 15 分钟 + 8 次」1 秒内进快照 `settings.remind.wake`，恢复默认后全部 unset 回到标准；自定义列表用新名称 |

截图（主控过目用）放在共享笔记目录 `remind-levels-shots/`：`settings-level-{restrained,standard,active}-zh-{light,dark}.png`、`settings-wake-en-light.png`（积极 + 固定间隔）。

**跟进（同日，主控转用户确认）：叫醒间隔改成一行三个数字，README / RELEASE 改新档位和新名称。** 去掉 `remindWakeSpacing` / `remindWakeMinutes` 和下拉框，改为 `remindWakeFirstMinutes`（5–720，默认 30）、`remindWakeStepMinutes`（0–720，默认 30，0 = 固定）、`remindWakeMaxHours`（1–24，默认 6），第 k 次间隔 = min(第一次后隔 + (k−1) × 每次多隔, max(最长, 第一次后隔))。

| 命令 | 结果 |
|---|---|
| `npm run verify` | 315 项全过。`remind-gate.test` 的设置项改写：默认 30 / +30 / 6 小时 → 间隔 30、60 … 360、360；每次多隔 0 = 固定；「最长」短于「第一次后隔」按「第一次后隔」算；四个键的范围、整数校验、默认相同发 unset；step 0 的固定 10 分钟叫醒、5 次上限、用户发消息清零照旧通过 |
| `npm run test:ui-stress` | 68 项全过，浏览器报错 0 |
| `node scripts/dock-ui-test.mjs` | 31 项全过，`~/.dsh` profile 哈希不变。积极档：没有下拉框，一行文字中英逐字核对，四个数字框默认 30 / 30 / 6 / 5；真实宿主上保存 15 / 0 / 2 小时 / 8 次 1 秒内进快照 `settings.remind.wake`，恢复默认全部 unset |

新截图在主检出 `.scratch/remind-levels-shots/`：`settings-wake-zh-light.png`、`settings-wake-en-light.png`。

## 0.2.0 亲测小修（二）：「联动」卡片改为家族状态展示（用户 2026-12-01，分支 `claude/interop-family-card-443321`）

| 命令 | 结果 |
|---|---|
| `npm run verify` | 288 项全过（i18n 326 键）。`interop.test` 覆盖宿主 `loader` 判断（带 scope 的包名、停用算没装、没有 / 抛错的 loader 算没装）和两个插件各三种状态（未安装 / 已安装 / 已联动）外加都没装、都联动；`settings-remind.test` 核对六行中英文案、旧 key 和两个设置项已删、页面没有开关、不写「未检测到」；`showContextLevel` / `showProjectBackground` 删除后，看板只按 `capabilities.strata` / `mem0Context` 显示 |
| `npm run test:ui-stress` | 68 项全过，浏览器报错 0（模拟快照去掉两个设置项、补上 `family`，看板断言不变） |
| `node scripts/dock-ui-test.mjs` | 30 项全过。临时 profile 里另装一个假 `dsh-mem0` 包（没有任何服务，相当于 Mem0 0.5.0），真实宿主快照给出 `family = { strata: absent, mem0: installed }`；再用模拟快照跑五种情况（都没装 / Strata 已安装 / Strata 已联动 / Mem0 已安装 / 都联动，中英 × 亮暗），每行一行高、状态列对齐、没有开关；`~/.dsh` profile 哈希不变 |

截图：`test-results/interop-family-card/`。`after-<情况>-<语言>-<亮暗>.png` 是最终样子（五种情况 × 中英 × 亮暗，共 20 张）；`before-*` 是改之前（`main` `3bc893f`，同一份夹具、同一套模拟快照）；`compare-*` 把前后上下拼在一起（「Strata 已安装」改前与「都没装」相同，没有单独的对比图）。

## 0.2.0 亲测小修（二）：清单条目「在此会话中修改」（用户 2026-12-02，同一分支）

| 命令 | 结果 |
|---|---|
| `npm run verify` | 300 项全过（i18n 329 键）。`sidebar-model.test` 新增 4 项：显示条件（有 / 无当前会话、当前会话在别的项目或没有项目、宿主没给输入框接口）；中英文案和实际清单文件名；只调 `captureInsertion` + `insertText`、不调 `setDraft` / `submit`；源码里不出现 `inputActions.submit / setDraft / insertQuote` |
| `npm run test:ui-stress` | 68 项全过，浏览器报错 0（新增「在此会话中修改」：按钮位置、已勾条目只有它、真实宿主输入框填入后原文保留、不发送、没有派发 RPC） |
| `node scripts/dock-ui-test.mjs` | 31 项全过，`~/.dsh` profile 哈希不变（没加新项，原因见下） |

ui-stress 跑的是真实宿主 web 客户端，侧栏拿到的是宿主真实的 `inputActions`：悬停时「在此会话中修改」排在「派发新会话」左边，已勾条目只有它；先在输入框里打「先说一句：」再点，输入框变成「先说一句：关于 PROGRESS.md 里这一项：「修复登录态过期后快照 401」——」，原文保留、没有发送、没有任何派发 RPC。dock-ui 没有加：它不打开 Slate 侧栏，ui-stress 已在真实宿主输入框上验证了「填入不发送」。

截图：`test-results/checklist-send-current/`（README 展示夹具 shop-web）。`before/hover-*` 是改之前（提交 `7405278`），`after/hover-*` 是悬停时的两个按钮，`after/filled-*` 是点了之后的输入框，`compare-*` 拼在一起；中英 × 亮暗。

## 0.2.0 亲测小修（二）：回来摘要三条规则（用户 2026-12-01，同一分支）

| 命令 | 结果 |
|---|---|
| `npm run verify` | 294 项全过。`away.test` 新增：离开期间什么都没发生 → 不显示；只有「等你处理」→ 不显示；回来后才完成 / 未通过 / 报错 / 提醒（用户 09:27→12:46、12:49 完成的例子）→ 不计入；横幅内容固定、清单用回来时的计数；`userActedAt` 晚于回来时刻 → 收起；Host 端 `isUserAction`：模型自己跑、Slate followup / 排队、Strata notice、runtime-context、`cancelled` / `unavailable` 审批、机器维护会话和子会话都不算，用户发消息、批准 / 拒绝、回答问题算 |
| `npm run test:ui-stress` | 68 项全过，浏览器报错 0。新增：离开期间没事（夹具里有待审批 / 待回答会话）→ 不出横幅、不分段；快照 `userActedAt` 早于回来时刻 → 横幅留着；晚于回来时刻 → 横幅收起，存储里记为已关闭 |
| `node scripts/dock-ui-test.mjs` | 31 项全过。新增真实宿主检查：发消息前 `userActedAt` 为 null；在输入框发一条消息后有值；之后（假模型）自己重试、报错 4 秒，值不变。`~/.dsh` profile 哈希不变 |

截图：`test-results/away-summary-fix/`。`before/` 是改之前（提交 `2f7ba3e`），`after/` 是改之后，同一个场景：离开 3 小时 39 分、期间什么都没发生，一个会话在回来 3 分钟后完成：改前出现「你离开了 3 小时 · 完成 1（1 个已验证）· 2 等你处理」，改后没有横幅。`compare-quiet-absence-*` 把前后左右拼在一起。README 的 `05-away-summary-*` 改前改后逐像素一致（展示夹具的事件都在离开期间），没有重拍。

补修（同日）：回来时的清单数按项目逐个记，宿主刚启动、清单还没加载（`checklist: null`）的项目继续等。`npm run verify` 295 项全过（`away.test` 新增：第一份快照未加载 → 不记录、不出横幅、不拿当前数代替；第二份加载后 → 记 11、报「9 → 11」；落在「没有复选框」提示 → 记为没有数；全部有结果后不再记；收起后不再记）。`npm run test:ui-stress` 68 项全过，浏览器报错 0（新增端到端：只有清单变化、第一份快照清单为 null → 没横幅、存储里没记；加载后 → 横幅出现「清单 9 → 12」）。`node scripts/dock-ui-test.mjs` 31 项全过。README `05-away-summary-*` 与上一版逐像素一致。

## 去掉「旧版记录」卡片（用户 2026-11-30 决定，分支 `claude/legacy-card-case-5d6337`）

| 命令 | 结果 |
|---|---|
| `npm run verify` | 全过（i18n 322 键）。单测改为：`listLegacy` / `exportLegacy` 返回 `slate/unknown-endpoint`；设置页源码里没有卡片；迁移与「旧文件不变」的单测保留 |
| `npm run test:ui-stress` | 68 项全过，浏览器报错 0 |
| `node scripts/dock-ui-test.mjs` | 28 项全过。新场景用 `scripts/legacy-fixture.mjs` 在磁盘上放 7 个 0.1.x 旧文件：设置页最后一张卡是「联动」，页面上没有任何旧版记录文字，两个旧 RPC 返回 `slate/unknown-endpoint`，旧文件哈希不变；`~/.dsh` profile 哈希不变 |

截图：`test-results/legacy-card/`。`legacy-before-*` 是去掉之前（`main` `d493da3`，同一份夹具），`settings-no-legacy-*` 是去掉之后的整页（中文浅色、英文深色）。

## 0.2.0 新方向集成验收（M12，分支 `claude/slate-020-m12-accept-da47df`，2026-11-30 新执行）

M8–M11（提醒引擎、项目板 P4 与清单、Dock 动效 D 与设置页、收件箱与回来摘要）合入后的整体验收。隔离方式同上；实机模型 `workbuddy/deepseek-v4.1-flash`，宿主 DSH `0.2.2-rc.5`。每个实机脚本结束时 `~/.dsh/profiles/{desktop,web}/package.json` 哈希与开始时一致，临时目录已删。逐条 AC 清单在 M12 PR 描述里。

### 1. 构建、门禁、单测、UI 压测、打包

| 命令 | 结果 |
|---|---|
| `npm run verify` | 30 个套件全过；中英 365 键一致；门禁 X1–X8、X2/X18/X20（M12 起 `additionalContexts` 在任何文件都禁止）、X7 白名单、X10/X11 静态、X17 静态、X19、宿主 CSS 变量 |
| AC-22 性能（单测里打印） | 实时事件 p99 0.019 ms；200 会话对账 CPU 中位数 6.7 ms（0.2.2 起每个样本是 5 次的均值、7 个样本取中位数；CI 上时间预算 ×2，Windows CI 的对账 CPU ×3 即 90 ms，CPU 计时按 15.625 ms 跳变，2026-12-05 单个 job 均值到过 67 ms）；500 会话冷启动 461 ms；快照 ≤ 64 KiB；**RSS 增量 32 MiB**（M12 补）；无触发钩子 p99 < 0.2 ms；**触发判定 p50 0.044 ms**（M12 补） |
| `npm run test:ui-stress` | 68 项全过，浏览器错误 0（360/420/600 × 中/英 × 浅/深；P4、清单、提醒记录、回来摘要、收件箱、降级变体） |
| `node scripts/dock-ui-test.mjs` | 27 项全过（AC-17、AC-18、AC-30、AC-31、X17；设置页两处交互按用户 2026-11-30 的决定每次断言） |
| `node scripts/remind-gates.mjs` | 通过 |
| `npm pack --dry-run` | 73 个文件，2.5 MB（11 张 README 截图），版本仍 `0.2.0` |

### 2. 实机

| 脚本 | 覆盖 | 结果 | 报告 |
|---|---|---|---|
| `e2e-remind.mjs` | AC-01（无触发、关闭档）、AC-24、AC-29（send、board、spawn、积极档唤醒与预算、重启补发） | 8 项全 PASS；AC-24 提醒 55 provider token，下一请求缓存命中覆盖 | `test-results/v020-remind-report.json` |
| `e2e-remind-cases.mjs`（M12 新增） | AC-25 真实会话、AC-26、AC-27 | stale、gap（含干净反例）、loop（含完全相同命令反例）、conflict、regress、AC-27 分档、recon 全 PASS；AC-26 升级 NOT REACHED（模型收到第一条提醒就照做，走不到「未回应」；升级由单测与 ui-stress 覆盖） | `test-results/v020-remind-cases-report.json` |
| `e2e-inbox.mjs` | AC-33、AC-34 | 6 项全 PASS | `test-results/v020-inbox-report.json` |
| `trio-020.mjs` | T1–T5、T8–T10 | 全 PASS | `test-results/v020-trio-report.json` |
| `trio-remind.mjs`（M12 新增） | T11–T13（T13 用 `scripts/e2e-strata-v2-mock/`） | T11、T12、T13 全 PASS（T12：10 个请求里每个最多新增 1 条插件提醒；这次 Strata 的 nudge 在第 4 个请求、Slate 的提醒在第 6 个，两者没有落在同一步，「同步顺延」由 M12 新增单测覆盖） | `test-results/v020-trio-remind-report.json` |
| `e2e-020.mjs` | AC-01–04、06、08、10、14–16、19 | AC-01/02/03/04/06/08/10/14 PASS；AC-16、AC-19 PARTIAL（按 11-29 裁决）；AC-15 首跑 FAIL（脚本向 P4 不显示的 idle 会话派发），改为向已完成会话派发后重跑 AC-02/08/15 全 PASS（报告 `meta.m12Rerun` 注明） | `test-results/v020-e2e-report.json` |

### 3. 本轮修复（联调与实机中发现）

1. 快照推送：`getSnapshot` 落在「变化」与合并推送之间时，所有 SSE 窗口漏掉这次变化（M11 发现）。`flush()` 改为与上次推送的 revision 比较。
2. 清单「让模型整理」在当前会话忙、设置为「发给那个会话」时改走提醒引擎的 `inject()` 队列（SPEC §2.12.5）。
3. 按轮 diff 在轮末之后才到，按到达时间记改动会让下一轮误报「验证过期」（实机发现）。
4. T12：标准档下工具结果经 `additionalContexts` 带出的提醒会和 Strata 的 nudge 落在同一步（实机发现）。按用户 2026-11-30 的决定，提醒统一由下一步 pre-step 追加并避让。
5. e2e-020 的 AC-15 改为向已完成会话派发（P4 看板不显示 idle 会话，§7.2 第 11 条）。

### 4. README 截图

全部来自夹具（虚构项目 `shop-web`），不含真实路径或个人信息：`node scripts/ui-stress-test.mjs --readme-shots=<dir>`、`README_SHOTS_DIR=<dir> node scripts/dock-ui-test.mjs`、`python3 scripts/compose-readme-shots.py <dir>`，再把 `<dir>/[0-9][0-9]-*.png` 拷到 `assets/screenshots/`。每种语言 9 张（看板浅 / 深、清单提示、提醒记录、回来摘要、底部栏浅 / 深、设置页浅 / 深），文件名带 `-zh-` / `-en-`；英文 README 只用 `-en-`、中文 README 只用 `-zh-`，两种语言画面和顺序一致，由 `npm run verify` 的 README 截图语言门禁（`scripts/readme-shots-lang.mjs`）检查。

## 本轮 0.2.0 重构验收（M5，分支 `claude/slate-020-m5-5f3479`）

### 1. 构建、门禁、单测、UI 压测、打包

| 命令 | 结果 |
|---|---|
| `npm run build` | `lib/client.js` 约 166 KB |
| `npm run verify` | 中英 197 键一致；静态门禁 X1/X2/X3/X4（词典）/X5/X6/X7/X8、M4 的 X10/X11 静态部分、图标、单条 EventSource，以及**宿主 CSS 变量门禁**（样式引用的每个 `--dsw-*` 必须在 `scripts/host-css-vars.json`，即 DSH 0.2.2-rc.5 实际定义的 451 个变量中；反向验证：探针文件引用 `--dsw-alias-state-error` 会被拦下）；15 个套件 **131/131** |
| `npm run test:ui-stress` | **40 项全过，浏览器错误 0**（真实 DSH web，360/420/600 px × 中/英 × 浅/深，X4–X7、X12–X15、AC-11–AC-15 的 Client 侧；AC-13 另断言水位的 `title` / `aria-label` 为「上下文已用 {n}%（{时间}读取）」/ `Context {n}% (read {time})`；悬停冻结 5 次推送 DOM 不变、离开 160 ms 内应用） |
| `node scripts/dock-ui-test.mjs` | **15 项全过**（AC-17、AC-18、X10/X11 运行时、热生效、三兄弟并排不换行；临时 DSH，`~/.dsh` 不变；颜色变量修复后重跑） |
| `npm pack --dry-run` | `lightcheng-dsh-slate-0.2.0.tgz`，56 个文件，不含 `scripts/`、`test/`、`.test-runtime/`、已删除的旧文件；版本仍为 `0.2.0` |

### 2. 隔离实机验收 `node plugin/scripts/e2e-020.mjs`（SPEC §6.3.3）

报告：[v020-e2e-report.json](test-results/v020-e2e-report.json)（2026-11-29 完整一轮，AC-15 取其后的定向重跑，AC-08 取解析修复后的确认重跑）。截图：`previews/v020-*.png`。

| AC | 结果 | 实测 |
|---|---|---|
| AC-01 0 Token | **PASS** | 装与不装 Slate：系统提示词 SHA-256 相同（`2f43f103…`，5965 B）、tools 相同（31 个，`7d72e7f8…`）、runtime context 段数相同（3）；Projects Tab 打开、周期 10 s 空闲 **600 s：模型请求 0 次**，期间对账 60 次 |
| AC-02 实时状态 | **PASS** | 真实 web 会话：`running → approval → running → failing`，每次变化到达浏览器 ≤ 254 ms（审批行 `touch ../outside-approved.txt`，结束行 `exit 1 · npm test`） |
| AC-03 跨进程与冷会话 | **PASS（按裁决后口径）** | 口径：强杀后 ≤ 2 分钟 + 一个对账周期内显示 `interrupted`（§2.7.2 的 2 分钟规则保留）。Headless 完成后 2.8 s 显示 `done`（周期 10 s）；强杀后 `interrupted` 出现在**最后一条事件之后 128.0 s**（强杀之后 126.4 s）。上限的算法：120 s（§2.7.2，从最后一条事件算起）+ 10 s（一个对账周期：越过阈值后的第一次对账最多晚一个周期开始）+ 15 s 容差（该次对账本身的耗时、250 ms 快照合并、脚本 500 ms 轮询），共 145 s。本次重跑时断言上限为 130 s，128.0 s 已在内 |
| AC-04 节律与暂停 | **PASS** | 可见时 24 s 内对账 2 次；页面隐藏 60 s：定时对账 **0** 次，实时会话照常进入快照；恢复可见后 **97 ms** 对账；设置页改「手动」**8 ms** 生效，25 s 内对账 0 次 |
| AC-06 过滤 | **PASS** | `[dsh-mem0:delegated review]`、空白草稿、已归档、真实 subagent 会话（1 个）都不出现，父会话正常；runtime-context 不改状态由 `state-machine.test` 覆盖 |
| AC-08 防误报 | **PASS** | `llm/retry` 注入 3 次 503 后成功 → `done`、从未 `error`；用户中止 → `idle`；`npm test \|\| true` → 不 `failing`；`ls does-not-exist` → 无证据；先失败后修好再通过 → `done`。一次重跑暴露并修复了退出码解析缺陷（见下文「本轮修复」）。修复后的确认重跑中模型用 `npm test 2>&1; echo "[exit code: $?]"`，被正确视为掩盖、两次都不记证据，会话为 `done`；有记录的「先失败后通过」由 `state-machine.test` 覆盖 |
| AC-10 0.1.2 升级 | **PASS** | 用 npm 上的 `@lightcheng/dsh-slate@0.1.2` tarball 与其 `store.js`/`domain.js` 生成 v1 状态（手填目标 + 1 个任务），原地装 0.2.0：目标与 2 条验收标准迁入 v3（`source: legacy`）；v1 文件 SHA-256 不变；设置页「旧版记录」列出并「复制为 Markdown」（382 字符，无绝对路径）；合成的本地 v2 文件可读 |
| AC-14 导航 | **PASS** | 会话行（跨工作区）、需介入行、Dock 悬停卡条目都打开目标会话，侧栏保持在「项目」Tab；已归档会话就地提示「This session is archived and cannot be opened」，不跳转 |
| AC-15 派发与修复 | **PASS** | 「新建会话修复」真实建会话并跳转，Tab 保持；提示词含失败命令、退出码与摘要，测试输出里的 `token=ghp_…` 变为 `[REDACTED]`，不含 `project_progress`；向空闲会话派发后它进入 `running` |
| AC-16 输出查看 | **PASS（按裁决后口径）** | 内存命中与冷日志（重启服务后按 callId 读）都显示完整输出并可复制（998 字符），密钥已遮盖；伪造 id 与跨会话 id 都返回 `slate/evidence-not-found`。宿主单条 bash 结果上限约 49 KB（80 KB 输出得到 49 953 B），64 KiB 是防御性上限，截断由 `test/rpc.test.mjs` 覆盖（SPEC §2.8 / §5.2 已注明） |
| AC-19 通信 | **Web 部分 PASS；Desktop 部分待实测** | 未认证 RPC / SSE 均 401；一个窗口 1 条 EventSource（Tab 与 Dock 共用）；SSE 稳定 10 s 额外轮询 0 次；`/dsh/` 反代子路径（`--trusted-host`）下 Tab 打开、Slate 请求 404 为 0、SSE 与 RPC 均 200。Desktop `dsh-app://` 部分由主控另开会话在用户的 Desktop Profile 上实测 |

浏览器侧 Slate 相关 console 错误 0，Host 输出无 Slate 报错。

### 3. 三件套联合测试 `node plugin/scripts/trio-020.mjs`（SPEC §6.3.4，Phase 1）

报告：[v020-trio-report.json](test-results/v020-trio-report.json)（T1/T9/T10 为裁决后重跑）。安装：Slate tarball、`@lightcheng/dsh-strata@0.5.1`（`../DSH-Strata` @ `741acd4` 打包）、`dsh-mem0@0.4.1`（`../DSH-Mem0` @ `6b9d5bf` 打包）；两个兄弟仓库只读，未改动。Mem0 用 `scripts/mock-mem0-server.mjs`（`backend: server`，`translateMemories`/`hygieneEnabled` 关），T3/T4 改用临时 HOME 下的一次性 OSS 存储（本地确定性 embedding 替身）；测试 user id `dsh-slate-trio-test-user`，未读写真实记忆。模型窗口设为 40K、Strata 压缩余量 1024，以便实测 65% / 75%。

| T | 结果 | 实测 |
|---|---|---|
| T1 水位 | **PASS（按裁决后口径）** | 口径：轮次结束时出现过 error 色，且同一时刻与 Strata 相差 ≤ 1 个百分点。另开一个停在观察会话上的窗口，记录被推高会话那一行：`67%` warning → `81%` error（轮次结束采样）→ `68%` warning（Strata 随即整理上下文）。同一时刻读数：Slate 67% 对 Strata 67.2%，Slate 68% 对 Strata 67.8%。悬停提示始终为「上下文已用 n%（刚刚读取）」；当前会话自己那一行不显示 |
| T2 阶段 | **PASS** | Strata 自动摘要折叠落地（tier 1，「automatic digest (3 messages)」），该会话详情出现 3 条折叠主题；在 Slate 存储、快照与详情中 grep 不到 summary 原文（5 段比对） |
| T3 worktree | **PASS** | 带 origin 的仓库与其 worktree 各一个会话：Slate 只有一个项目 `trio-shared`；两个会话的 Mem0 chip 均为「project trio-shared」，逐字相等 |
| T4 主目录与默认工作区 | **PASS** | 主目录会话与默认工作区会话都归入「未归属项目」；Mem0 chip 均为「global」。需要把临时 HOME 放在任何 git 仓库之外且路径不含软链（`LIVE_RUN_ROOT=/private/tmp/...`），原因见下 |
| T5 server 后端 | **PASS** | `mem0Context` 为 false；无项目背景、无「存入记忆」、无 `—`/`0%`/未安装占位；console 错误 0 |
| T8 三个 Dock | **PASS** | 右侧栏打开、composer 560 px：Mem0 → Strata → Slate 同一行、不重叠；Slate 短句「待命」宽 22 px（12 个汉字 132 px） |
| T9 请求体 | **PASS（按裁决后口径）** | 口径：屏蔽宿主写入的两类字段后，比较**前两个**请求（系统提示词 + tools + 全部 messages，模型的回复尚未让两边分叉）逐字节相同。屏蔽的字段：①宿主时间戳（runtime-context 中的 ISO 日期时间，如 `2026-11-29T10:12:27+08:00[Asia/Taipei]` → `<host-time>`）；②宿主 Web 地址端口（`http://127.0.0.1:<port>`）。两种环境（只装 Mem0+Strata / 三者都装）先后在同一固定端口运行，各用全新 Mem0 用户，同一 3 轮脚本。结果：第 1、2 个请求屏蔽后逐字节相同（49 379 B、49 478 B，各屏蔽 2 处）；不屏蔽时两者只差宿主时间戳。此前严格口径（全部请求、不屏蔽）的记录见报告 `previousStrictRun` |
| T10 宿主侧开销 | **PASS（按裁决后口径）** | 口径：3 会话并发、Slate 周期 10 s，宿主侧「用户消息提交 → 请求离开宿主」中位数差 ≤ 5 ms，装 Slate 时事件循环卡顿 p99 ≤ 10 ms。装与不装交替 3 次合并样本（各 72 个，每次先丢弃一轮预热）：中位数 65 → 62 ms（−3 ms）；事件循环卡顿 p99（10 ms 采样，已扣除采样间隔）装 Slate 时 4.2–4.6 ms，不装时 3.9–5.7 ms。单次对比曾得 −8 ms 与 +5.5 ms，噪声与阈值同量级，所以用交替合并。首字延迟只记录、不判定 |

**测试环境发现**：DSH 的默认工作区固定在真实 `~/Documents/deepseek-harness/default-workspace`，不随 `HOME` 变；而宿主进程的 `os.homedir()`（Slate 与 Mem0 的主目录规则都用它）跟随 `HOME`。实机测试从不让模型在默认工作区里执行命令；本轮唯一一次误写（探索阶段的 `touch approved.txt`）已当场删除，该目录现为空。另：会话 cwd 经 `realpath`，`os.homedir()` 不经，主目录路径含软链时「主目录」规则会失效（Slate 与 Mem0 的 vendor 规则相同），列为后续项。

### 4. 本轮修复（联调与验收中发现）

- 侧栏 `setGoal`/`clearGoal` 发 `revision`（原发 `expectedRevision`，Host 读不到，AC-09 冲突无法产生）；`refresh` 带 `clientId`（3 秒限流按窗口）。
- 窗口隐藏 / 显示时上报 `presence`；SSE 持有的窗口不再在 150 s 后过期（原先只有 SSE 的窗口会悄悄停掉定时对账）。AC-04 实机通过即验证了这两点。
- 新端点 `resolveProject({ sessionId })`：侧栏挂在空白草稿上时也能得到「当前项目」（草稿按 §2.5.3 不进快照），该项目以 0 会话留在快照里。**§5.2 的新增项，待主控确认写入 SPEC。**
- `getSessionDetail.changes` 读 M2 的 `{ total, deleted, top }`；无标题会话显示「会话 <短 ID>」；Dock 浮窗给未归属项目命名。
- 证据解析取**最后一个** `[exit code: N]`（宿主追加的那个）：模型自己 `echo "[exit code: $?]"` 时，原实现失败算 failed、修好后却被当成掩盖忽略，会话停在 `failing`。

- **主控裁决后（2026-11-29）**：`dock.css` 两处引用了宿主不存在、且无备用值的变量（`.slate-glyph.is-unavailable` 的 `--dsw-alias-label-quaternary`、`.slate-error` 的 `--dsw-alias-state-error`），颜色实际丢失，已改为宿主实际名；`styles.css` 去掉不存在的备用名；`verify` 新增宿主 CSS 变量门禁。`resolveProject` 收紧为受控例外（只认本进程活跃会话，拒绝 subagent、机器维护、已归档、不存在的 id，只返回 `{ projectId, name, kind }`），补了越权测试。快照增加 `ratioAt`，水位提示写明读取时间。
- 实机脚本不再写死本机 Playwright 路径：从 `PLAYWRIGHT_ENTRY` 读取，未设置时 `import('playwright')`，都没有时给出明确报错。

### 5. 已知后续项

- 主目录路径含软链时，「主目录 → 未归属项目」规则失效（会话 cwd 经 `realpath`，`os.homedir()` 不经）。规则来自 vendor 的 Mem0 `project-scope.js`，已由用户转给 Mem0 主控；Slate 不改 vendor 文件。
- DSH-Strata 的 `client.js` 引用了宿主未定义的 `--dsw-alias-state-warning-primary`（5 处）；如需修正，请转 Strata 主控。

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

# DSH-Slate · 实施交接

更新时间：2026-12-12
当前阶段：**线上最新发布版本是 `0.2.8`（2026-12-10，PR #40、#41）。** `plugin/package.json` 是 `0.2.8`，npm 的 `latest` 是 `0.2.8`，tag `v0.2.8` 指向 main `7470b53`，GitHub Release v0.2.8 是 Latest。main 上已合入、还没发版的改动：设置页浮动保存栏（PR #42）。发布说明见 [RELEASE.md](RELEASE.md)。

## 分支与 PR 规矩

- 一切改动都走 PR 合入 `main`，不在本地快进合并，也不直接推 `main`。
- 一个系列一个 PR：小改动攒成一个 PR，大改动单独一个 PR；改版本号和发布说明的发版 PR 也单独开。
- 合并用 merge commit，合并前锁定 PR 的 head；CI（ubuntu、macos、windows 三平台）全绿才合并。
- 本地 `npm run verify` 只在本机平台上跑，Windows 上的问题要看 CI。
- 版本号、tag、GitHub Release 和 npm 发布都要等用户明确下令。

## 从这里开始

```sh
cd plugin
npm run build
npm run verify
npm run test:ui-stress
node scripts/dock-ui-test.mjs
npm pack --dry-run
```

- `npm run verify`（`scripts/verify.mjs`）：构建、静态门禁（含提醒引擎门禁 `scripts/remind-gates.mjs`、README 截图语言门禁 `scripts/readme-shots-lang.mjs`、文档与 i18n 检查）和全部单测。2026-12-12 在 main 上（Node 24）全过；各版发版时的数字见 [RELEASE.md](RELEASE.md) 的「怎么验证的」。
- `npm run test:ui-stress`（`scripts/ui-stress-test.mjs`）：侧栏 UI 压测，0.2.3 时 72/72。首次运行前要先配好 `workspace-controller.documentsDirectory`，否则不挂载。
- `node scripts/dock-ui-test.mjs`：Dock 与设置页，0.2.3 时 32/32；旧版 0.1.x 记录的夹具在 `scripts/legacy-fixture.mjs`。

需要模型的实机脚本（临时 `DSH_HOME` / `HOME`，不碰 `~/.dsh`；都要 `PLAYWRIGHT_ENTRY`；共用 `scripts/live-harness.mjs`，模型经本地录制代理走 Magpie 网关，默认 `workbuddy/deepseek-v4.1-flash`，可用 `E2E_MODEL` 换）。实机测试交给 Codex 跑，用隔离 profile：

| 脚本 | 覆盖 |
|---|---|
| `scripts/e2e-020.mjs` | AC-01–04、06、08、10、14–16、19（约 50 分钟，含 10 分钟空闲窗口；`E2E_ONLY=ac02,ac14` 只跑部分；`E2E_FAKE_MODEL=1` 用固定回复，不连网关） |
| `scripts/e2e-remind.mjs` | AC-01（无触发 / 关闭档）、AC-24、AC-29（send / board / spawn / 积极档唤醒 / 重启补发） |
| `scripts/e2e-remind-cases.mjs` | AC-25 真实会话（stale、gap、loop 与反例、conflict、regress、recon）、AC-26 升级、AC-27 分档 |
| `scripts/e2e-remind-hot.mjs` | 设置热生效后提醒行为跟着变（M10） |
| `scripts/e2e-inbox.mjs` | AC-33 别的对话在等你时的图标、提示条跳转和 DSH 卡片作答，AC-34 续跑接口与「进度回顾」提示（约 5 分钟；支持 `E2E_FAKE_MODEL=1`） |
| `scripts/e2e-inject-first.mjs` | AC-36：测试未通过时当轮提醒模型（0.2.2），在仓库根目录运行 |
| `scripts/e2e-failing-intent.mjs` | TESTING.md 里 0.2.2 命令识别修复的第三层实测（需要带 `zlib.zstdDecompressSync` 的 Node） |
| `scripts/trio-020.mjs` | T1–T5、T8–T10（需要旁边的 `../DSH-Strata`、`../DSH-Mem0` 检出，或用 `STRATA_DIR`、`MEM0_DIR` 指定；支持 `E2E_FAKE_MODEL=1`） |
| `scripts/trio-remind.mjs` | T11–T13（T13 用 `scripts/e2e-strata-v2-mock/` 模拟 Strata v2 `lines()`） |

README 截图：`node scripts/ui-stress-test.mjs --readme-shots=<dir>`，`README_SHOTS_DIR=<dir> node scripts/dock-ui-test.mjs`，再 `python3 scripts/compose-readme-shots.py <dir>`（需要 Pillow），把 `<dir>/[0-9][0-9]-*.png` 拷到 `assets/screenshots/`。数据全部来自夹具。中英文各一套，文件名带 `-zh-` / `-en-`，每个 README 只用自己语言的图（`npm run verify` 检查）。

改检查分类规则（`src/observer.js`、`src/evidence.js`）时，可用 `node scripts/replay-classifier.mjs --old <旧 src> --new <新 src> --out <dir> <数据路径>…` 把录下来的命令过一遍新旧两版，列出判定不同的地方（只读）。

先读 [SPEC.md](SPEC.md)（唯一权威规格）、[AGENTS.md](AGENTS.md)（边界与隔离规则）、[TESTING.md](TESTING.md)（本轮结果与历史基线）。

## Slate 是什么（0.2.x）

Slate 是纯宿主侧监控：不调用模型、不注册工具、不改提示词；没有问题时 0 Token，有问题时只往出问题的会话末尾追加一条 ≤ 120 token 的短提醒（4 档强度，可关闭）。界面是右侧栏「项目」Tab（项目板 P4：回来摘要、项目卡与进度清单、需要确认、运行中、Slate 提醒记录、近期完成）、Composer Dock（家族三色与动效 D）和设置页（插件 → Slate）。详见 [README.md](README.md)。

## 代码地图（`plugin/`）

| 区域 | 文件 |
|---|---|
| Host 入口 | `index.js`（`createSlateEngine`，只在 `connection` 内挂载；热生效监听挂在插件自己的 ctx 上） |
| 采集引擎（M2） | `src/tracker.js` 实时轨，`src/reconcile.js` 对账轨与 presence，`src/discovery.js` 多源枚举 / projcache / 日志定位，`src/coldlog.js` 多帧 zstd，`src/identity.js` + `src/vendor/project-scope.js` 项目身份，`src/state-machine.js`，`src/snapshot.js`，`src/redact.js`，`src/interop.js`（Strata / Mem0） |
| 通信 | `src/rpc.js`（RPC + SSE，§5.2 端点 + M5 的 `resolveProject`） |
| 证据 | `src/observer.js`（shell 配对）、`src/evidence.js`（退出码协议、掩盖识别、测试计数）、`src/shell-command.js`（复合命令与引号拆分，0.2.2） |
| 脱敏（0.2.3） | `src/redact.js`：宿主临时文件路径显示成 `[host temp file]`，其他临时路径（含 `file://` 链接）显示成 `[temp path]`；会话缓存不存绝对路径 |
| 存储与迁移（M1） | `src/store.js`（v3）、`src/legacy.js`（0.1.x 迁移与只读导出）、`src/export.js` |
| 派发 | `src/dispatch.js`（唯一允许 `session/prompt` 的文件） |
| 提醒引擎（M8） | `src/remind/engine.js` 判定与记录，`causes.js` 去重 / 升级，`deliver.js` 唯一挂钩子并调 `inject` / `followup`，`text.js` 文案，`store.js` 待发队列 / 记录 / lineage；`src/files.js` 逐会话文件改动；`src/settings.js` 档预设 |
| 清单（M9） | `src/checklist.js`（只读查找与解析）、`src/checklist-rpc.js` |
| 收件箱与回来摘要（M11） | `src/inbox.js`（Client，按宿主版本固定）、`src/away.js`、`src/host-version.js` |
| Client | `src/client.js`（壳、模块级快照 feed、Tab 注册），`src/ui/model.js` + `src/ui/sidebar.js`（侧栏，M3），`src/dock-model.js` + `src/dock.js` + `src/dock.css`（Dock，M4），`src/settings-page.js` + `src/settings.js` + `src/settings-remind.js` + `lib/config.js`（设置），`src/i18n/`（中英文案），`src/family.js`（三边共用的「联动」状态，整份拷贝，改动要与 Strata、Mem0 同步） |
| 构建与门禁 | `scripts/build.mjs`、`scripts/verify.mjs`（X1–X8、X10/X11 静态、图标、单条 EventSource） |
| 实机脚本 | `scripts/ui-stress-test.mjs`、`scripts/dock-ui-test.mjs`、`scripts/e2e-*.mjs`、`scripts/trio-*.mjs`、`scripts/live-harness.mjs`、`scripts/e2e-helper/`（测试专用插件，不发布） |

## 已核实的宿主事实（DSH 0.2.2-rc.5，本轮补充）

- `loader/volatile-update` 只发到插件自己的 ctx；`connection` 子 ctx 上的监听从不触发（M4）。
- `link:` 安装时可选 peer `@deepseek-ai/schemastery` 解析不到，设置页 schema 为空；试用一律用 tarball / npm 包。
- web Profile 的默认工作区固定在真实的 `~/Documents/deepseek-harness/default-workspace`，**改 `HOME` 也不变**；宿主进程的 `os.homedir()` 却跟随 `HOME`。隔离测试绝不能让模型在默认工作区里跑命令（新会话一律建在临时目录注册的工作区里）。
- 会话 cwd 经 `realpath`，`os.homedir()` 不经：主目录路径含软链时「主目录」规则失效（Slate 与 Mem0 的 vendor 规则相同）。
- `session/list.running` 只反映本进程；其他进程（含 `dsh headless`）正在跑的会话也是 `false`。`session.lock` 是空文件（系统级锁），读不出 pid。
- bash 工具结果在宿主侧被限制在约 49 KB，Slate 的 64 KiB 截断在实机上触发不到。
- 浏览器通过 `api/remote.mux`（WebSocket）连网关；反代 `/dsh/` 时必须转发 WebSocket 升级。
- 宿主 token 名：`--dsw-alias-state-error-primary`、`--dsw-alias-state-warn-primary`、`--dsw-alias-label-dimmed`。宿主定义的全部 `--dsw-*` 在 `plugin/scripts/host-css-vars.json`，宿主升级时重新生成。
- 实机脚本需要 Playwright：设置 `PLAYWRIGHT_ENTRY` 指向 `playwright/index.mjs`，或在 `plugin/` 安装 `playwright`。
- `workspace/changes` 的明细在轮末之后（常在 `turn/end` 之后）才取得到。按到达时间记改动会把「验证通过前的改动」记成之后（M12 实机发现，已修：工具记过的路径保留原时间，其余按本轮最后一次 shell 调用计）。
- `getSnapshot` 与 SSE 合并推送之间的竞态（M11 发现）已修：推送按「上次推送的 revision」比较。
- 实机提醒用例里，模型常常会照提醒去做（即使提示词要它别动），所以「提醒未回应 → 升级」很难在实机走到；升级路径以单元测试与 ui-stress 为准，实机只断言 Slate 可控的部分。

## 主控裁决（2026-11-29，已落实）

1. AC-03 保留 §2.7.2 的 2 分钟规则，口径改为「≤ 2 分钟 + 一个对账周期」，e2e 留 15 s 容差。
2. T10 改为宿主侧「提交 → 请求离开宿主」中位数差 ≤ 5 ms，加事件循环卡顿 p99 ≤ 10 ms。
3. T1：水位显示最近一次采样；悬停提示为「上下文已用 {n}%（{时间}读取）」。
4. T9：屏蔽宿主时间戳与 Web 地址端口后，比较前两个请求逐字节相同。
5. AC-16 截断由单测覆盖。
6. AC-19 的 Desktop 部分由主控另开会话实测。
7. `resolveProject` 写入 §5.1 / §5.2（受控例外）。
8. 颜色变量用宿主实际名，`verify` 加门禁（`scripts/host-css-vars.json`）。
9. 主目录软链问题交 Mem0 主控。

仍待：AC-19 Desktop 部分由主控另行实测。

## 发版流程（0.2.3 实际走法）

1. 功能 PR 合入 main 后，用户下令才开发版 PR：`plugin/package.json` 的 `version`、[RELEASE.md](RELEASE.md) 与 `plugin/RELEASE.md` 新一节（照上一版格式，英文在前、中文在后）、README 与 MARKETPLACE 里的版本说明。跑 `npm run verify` 和 `npm pack --dry-run`。
2. 发版 PR 的 CI 全绿、用户下令后，用 merge commit 合并。
3. 建 GitHub Release `vX.Y.Z`（指向合并后的 main，与 `version` 一致）：
   ```sh
   gh release create vX.Y.Z --target main --title "<标题>" --notes-file <正文文件>
   ```
   正文用 RELEASE.md 里那一节（英文在前，`---` 后接中文，不带版本标题）。0.2.2 的标题照 Mem0 写成 `v0.2.2 — 中文要点 / English points`，0.2.3 的标题只写了 `v0.2.3`。
4. Release 触发 `.github/workflows/release.yml`：核对 tag 与 `version`，在 `plugin/` 里跑 `npm run verify`，经 npm OIDC 发布到 `latest`（pre-release 发到 `next`）。之后 `npm view @lightcheng/dsh-slate dist-tags` 核对；registry 可能要几分钟才显示新版本。
5. 用户亲测用 tarball（不要用 `link:`）：
   ```sh
   cd plugin && npm pack
   dsh plugin --profile desktop add ./lightcheng-dsh-slate-X.Y.Z.tgz @deepseek-ai/schemastery
   ```
6. 市场条目（awesome-dsh-plugin）按 [MARKETPLACE.md](MARKETPLACE.md) 维护。更新条目的 PR #21162 还没合并（2026-12-06 查），上游 main 上仍是 0.1.x 的描述。

## 已知问题

- AC-16（截断）实机只到 PARTIAL，以单测为准（bash 工具结果在宿主侧被限制在约 49 KB，64 KiB 截断实机触发不到）。
- AC-22：全量跑时触发判定的单次最大耗时偶尔超过 SPEC 的 0.5 ms（0.548 / 0.842 ms），单独复测都在 0.4 ms 以下；测试只断言 p50。
- `HOME` 放在 `/private/tmp` 下时，`test/redact.test.mjs` 有两项会挂（`HOME` 被当成临时路径），属测试环境问题。

## 之后

1. 发版浮动保存栏（PR #42），等用户下令。
2. M6（Mem0 `mem0Context` 与「项目背景」「存入记忆」）等 Mem0 主控确认 SPEC §3.6。（2026-12-05 时的状态，本次没有复核）
3. Strata v2 `lines()` 合入后：用真实 v2 重跑 `trio-remind.mjs` 的 T13，并按 Strata 对 S1 的答复确定交接线（`src/interop.js` 的 `relayLineOf` / `RELAY_LEAD`）。（2026-12-05 时的状态，本次没有复核）
4. 宿主升级后开放就地审批与回答（SPEC §4.2.4，用户 2026-11-30 确认）：先在新版本的隔离环境里用 `PLAYWRIGHT_ENTRY=… node scripts/e2e-inbox.mjs` 重跑 AC-33，全部通过后再把版本号加进 `src/inbox.js` 的 `INBOX_VERIFIED_HOSTS`；这个改动单独开一个 PR，PR 里附 e2e-inbox 报告。没加进列表的版本一律只显示「打开会话」。（2026-12-26：就地审批的界面在 0.3.2 已随右侧栏页面删除，`src/inbox.js` 现在没有界面在用；`e2e-inbox.mjs` 只验跳转后在 DSH 自己的卡片上操作，不能再当作放开版本号的依据。）

## 历史版本

- `v0.2.8`（线上 `latest`，2026-12-10）：「让 DSH 帮我配决策模型」弹窗升级，刷新设置页截图（PR #40、#41）。
- `v0.2.7`（2026-12-10）：规则学习 120s 超时与预算收尾、「Slate 学到了什么」改版；内置文件分类与工具链补齐；可选决策模型分类引擎（PR #36–#39）。
- `v0.2.6`（2026-12-10）：规则学习适配推理模型、错误码双语提示；Windows CI 冷启动预算（PR #33–#35）。
- `v0.2.5`（2026-12-08）：通用任务模式、声明式规则层与可选规则自学习（PR #32）。
- `v0.2.4`（2026-12-06）：读出后面跟着 npm 提示的回显退出码，修 AC-08（PR #29–#31）。
- `v0.2.3`（2026-12-06）：隐去宿主临时路径；提醒记录里可「查看输出」，早几轮和 DSH 重启后也能看（PR #27、#28）。
- `v0.2.2`（2026-12-05）：测试未通过先当轮提醒模型，仍未解决才转给你；「在原会话修复」；命令识别修复（PR #23–#26）。
- `v0.2.1`（2026-12-04）：「知道了」、三层提醒记录、种类改名、重启后恢复提醒（PR #21、#22）。
- `v0.2.0`（2026-12-04）：整体重写为宿主侧监控与短提醒（PR #1–#20）。
- `v0.1.2`：`ops_bash` 证据核验、Windows 命令匹配。
- `v0.1.1`：失效会话跳转守卫、任务删除、Windows 修复。
- `v0.1.0`：首个公开版本，三平台 CI、npm OIDC、awesome-dsh-plugin PR #17699。
- 旧版本地 0.2.0 草案（工具汇报模型）已被本次重构取代，结果见 TESTING.md 的历史一节。

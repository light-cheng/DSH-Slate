# DSH-Slate · 实施交接

更新时间：2026-12-05
当前阶段：**线上最新发布版本是 `0.2.1`（2026-12-04，PR #21、#22）。0.2.2 的修复（复合命令与临时检查脚本不再误报「测试未通过」）已合入 main（PR #23），还没发版。** `plugin/package.json` 仍是 `0.2.1`；0.2.2 的版本号、tag 和 Release 另做。0.2.2 的发布说明草稿在 [RELEASE.md](RELEASE.md)。

## 从这里开始

```sh
cd plugin
npm run build
npm run verify
npm run test:ui-stress
node scripts/dock-ui-test.mjs
npm pack --dry-run
```

需要模型的实机脚本（临时 `DSH_HOME` / `HOME`，不碰 `~/.dsh`；都要 `PLAYWRIGHT_ENTRY`）：

| 脚本 | 覆盖 |
|---|---|
| `scripts/e2e-020.mjs` | AC-01–04、06、08、10、14–16、19（约 50 分钟，含 10 分钟空闲窗口；`E2E_ONLY=ac02,ac14` 只跑部分） |
| `scripts/e2e-remind.mjs` | AC-01（无触发 / 关闭档）、AC-24、AC-29（send / board / spawn / 积极档唤醒 / 重启补发） |
| `scripts/e2e-remind-cases.mjs` | AC-25 真实会话（stale、gap、loop 与反例、conflict、regress、recon）、AC-26 升级、AC-27 分档 |
| `scripts/e2e-remind-hot.mjs` | 设置热生效后提醒行为跟着变（M10） |
| `scripts/e2e-inbox.mjs` | AC-33 就地审批与回答、AC-34 续跑与回来摘要 |
| `scripts/trio-020.mjs` | T1–T5、T8–T10（需要旁边的 `../DSH-Strata`、`../DSH-Mem0` 检出） |
| `scripts/trio-remind.mjs` | T11–T13（T13 用 `scripts/e2e-strata-v2-mock/` 模拟 Strata v2 `lines()`） |

README 截图：`node scripts/ui-stress-test.mjs --readme-shots=<dir>`，`README_SHOTS_DIR=<dir> node scripts/dock-ui-test.mjs`，再 `python3 scripts/compose-readme-shots.py <dir>`（需要 Pillow），把 `<dir>/[0-9][0-9]-*.png` 拷到 `assets/screenshots/`。数据全部来自夹具。中英文各一套，文件名带 `-zh-` / `-en-`，每个 README 只用自己语言的图（`npm run verify` 检查）。

先读 [SPEC.md](SPEC.md)（唯一权威规格）、[AGENTS.md](AGENTS.md)（边界与隔离规则）、[TESTING.md](TESTING.md)（本轮结果与历史基线）。

## 0.2.0 是什么

Slate 是纯宿主侧监控：不调用模型、不注册工具、不改提示词；没有问题时 0 Token，有问题时只往出问题的会话末尾追加一条 ≤ 120 token 的短提醒（4 档强度，可关闭）。界面是右侧栏「项目」Tab（项目板 P4：回来摘要、项目卡与进度清单、需要确认、运行中、Slate 提醒记录、近期完成）、Composer Dock（家族三色与动效 D）和设置页（插件 → Slate）。详见 [README.md](README.md)。

## 代码地图（`plugin/`）

| 区域 | 文件 |
|---|---|
| Host 入口 | `index.js`（`createSlateEngine`，只在 `connection` 内挂载；热生效监听挂在插件自己的 ctx 上） |
| 采集引擎（M2） | `src/tracker.js` 实时轨，`src/reconcile.js` 对账轨与 presence，`src/discovery.js` 多源枚举 / projcache / 日志定位，`src/coldlog.js` 多帧 zstd，`src/identity.js` + `src/vendor/project-scope.js` 项目身份，`src/state-machine.js`，`src/snapshot.js`，`src/redact.js`，`src/interop.js`（Strata / Mem0） |
| 通信 | `src/rpc.js`（RPC + SSE，§5.2 端点 + M5 的 `resolveProject`） |
| 证据 | `src/observer.js`（shell 配对）、`src/evidence.js`（退出码协议、掩盖识别、测试计数） |
| 存储与迁移（M1） | `src/store.js`（v3）、`src/legacy.js`（0.1.x 迁移与只读导出）、`src/export.js` |
| 派发 | `src/dispatch.js`（唯一允许 `session/prompt` 的文件） |
| 提醒引擎（M8） | `src/remind/engine.js` 判定与记录，`causes.js` 去重 / 升级，`deliver.js` 唯一挂钩子并调 `inject` / `followup`，`text.js` 文案，`store.js` 待发队列 / 记录 / lineage；`src/files.js` 逐会话文件改动；`src/settings.js` 档预设 |
| 清单（M9） | `src/checklist.js`（只读查找与解析）、`src/checklist-rpc.js` |
| 收件箱与回来摘要（M11） | `src/inbox.js`（Client，按宿主版本固定）、`src/away.js`、`src/host-version.js` |
| Client | `src/client.js`（壳、模块级快照 feed、Tab 注册），`src/ui/model.js` + `src/ui/sidebar.js`（侧栏，M3），`src/dock-model.js` + `src/dock.js` + `src/dock.css`（Dock，M4），`src/settings-page.js` + `src/settings.js` + `lib/config.js`（设置） |
| 构建与门禁 | `scripts/build.mjs`、`scripts/verify.mjs`（X1–X8、X10/X11 静态、图标、单条 EventSource） |
| 实机脚本 | `scripts/ui-stress-test.mjs`、`scripts/dock-ui-test.mjs`、`scripts/e2e-020.mjs`、`scripts/trio-020.mjs`、`scripts/live-harness.mjs`、`scripts/e2e-helper/`（测试专用插件，不发布） |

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

## 下一步

1. 发 0.2.2：另开 PR 把 `plugin/package.json` 改成 `0.2.2`，RELEASE.md 里 `v0.2.2 — 未发布 / Unreleased` 换成发版日期。
2. 用户用 tarball 在自己的 Profile 亲测（不要用 `link:`）：
   ```sh
   cd plugin && npm pack
   dsh plugin --profile desktop add ./lightcheng-dsh-slate-0.2.2.tgz @deepseek-ai/schemastery
   ```
3. 用户明确下令后才发布：Release 标题照 Mem0 写成 `v0.2.2 — 中文要点 / English points`，正文用 RELEASE.md 里 v0.2.2 那一节（英文在前，`---` 后接中文，不带版本标题）。
   ```sh
   git push origin main
   gh release create v0.2.2 --target main --title "<标题>" --notes-file <正文文件>
   ```
   Release 触发 `.github/workflows/release.yml`，经 npm OIDC 发布 `@lightcheng/dsh-slate@0.2.2`。市场条目（awesome-dsh-plugin PR #21162）按 MARKETPLACE.md 维护。
4. M6（Mem0 `mem0Context` 与「项目背景」「存入记忆」）等 Mem0 主控确认 SPEC §3.6。
5. Strata v2 `lines()` 合入后：用真实 v2 重跑 `trio-remind.mjs` 的 T13，并按 Strata 对 S1 的答复确定交接线（`src/interop.js` 的 `relayLineOf` / `RELAY_LEAD`）。
6. 宿主升级后开放就地审批与回答（SPEC §4.2.4，用户 2026-11-30 确认）：先在新版本的隔离环境里用 `PLAYWRIGHT_ENTRY=… node scripts/e2e-inbox.mjs` 重跑 AC-33，全部通过后再把版本号加进 `src/inbox.js` 的 `INBOX_VERIFIED_HOSTS`；这个改动单独开一个 PR，PR 里附 e2e-inbox 报告。没加进列表的版本一律只显示「打开会话」。

## 历史版本

- `v0.2.1`（线上 `latest`，2026-12-04）：「知道了」、三层提醒记录、种类改名、重启后恢复提醒（PR #21、#22）。
- `v0.2.0`（2026-12-04）：整体重写为宿主侧监控与短提醒（PR #1–#20）。
- `v0.1.2`：`ops_bash` 证据核验、Windows 命令匹配。
- `v0.1.1`：失效会话跳转守卫、任务删除、Windows 修复。
- `v0.1.0`：首个公开版本，三平台 CI、npm OIDC、awesome-dsh-plugin PR #17699。
- 旧版本地 0.2.0 草案（工具汇报模型）已被本次重构取代，结果见 TESTING.md 的历史一节。

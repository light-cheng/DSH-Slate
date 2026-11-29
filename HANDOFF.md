# DSH-Slate · 实施交接

更新时间：2026-11-29
当前阶段：**0.2.0 重构 M5（集成联调与 Phase 1 验收）完成，主控裁决已落实；以叠加 PR 系列（light-cheng/DSH-Slate #1–#7）评审，待用户亲测与下令发布。** 线上最新发布版本仍是 `0.1.2`（npm `@lightcheng/dsh-slate@0.1.2` + GitHub Release `v0.1.2`）。`plugin/package.json` 保持 `0.2.0`；分支以 `slate-020/07-integration` 推送供 PR 评审，未打 tag、未建 Release、未发 npm。

## 从这里开始

```sh
cd plugin
npm run build
npm run verify
npm run test:ui-stress
node scripts/dock-ui-test.mjs
npm pack --dry-run
```

需要模型的实机脚本（临时 `DSH_HOME` / `HOME`，不碰 `~/.dsh`）：`node scripts/e2e-020.mjs`（约 50 分钟，含 10 分钟空闲窗口；`E2E_ONLY=ac02,ac14` 只跑部分）、`node scripts/trio-020.mjs`（需要旁边的 `../DSH-Strata`、`../DSH-Mem0` 检出）。

先读 [SPEC.md](SPEC.md)（唯一权威规格）、[AGENTS.md](AGENTS.md)（边界与隔离规则）、[TESTING.md](TESTING.md)（本轮结果与历史基线）。

## 0.2.0 是什么

Slate 改为纯宿主侧监控，不调用模型、不注册工具、不改提示词。界面只有右侧栏「项目」Tab、Composer Dock（底部栏）和设置页（插件 → Slate），主体石墨单色。详见 [README.md](README.md)。

## 代码地图（`plugin/`）

| 区域 | 文件 |
|---|---|
| Host 入口 | `index.js`（`createSlateEngine`，只在 `connection` 内挂载；热生效监听挂在插件自己的 ctx 上） |
| 采集引擎（M2） | `src/tracker.js` 实时轨，`src/reconcile.js` 对账轨与 presence，`src/discovery.js` 多源枚举 / projcache / 日志定位，`src/coldlog.js` 多帧 zstd，`src/identity.js` + `src/vendor/project-scope.js` 项目身份，`src/state-machine.js`，`src/snapshot.js`，`src/redact.js`，`src/interop.js`（Strata / Mem0） |
| 通信 | `src/rpc.js`（RPC + SSE，§5.2 端点 + M5 的 `resolveProject`） |
| 证据 | `src/observer.js`（shell 配对）、`src/evidence.js`（退出码协议、掩盖识别、测试计数） |
| 存储与迁移（M1） | `src/store.js`（v3）、`src/legacy.js`（0.1.x 迁移与只读导出）、`src/export.js` |
| 派发 | `src/dispatch.js`（唯一允许 `session/prompt` 的文件） |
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

## 主控裁决（2026-11-29，已落实）

1. AC-03 保留 §2.7.2 的 2 分钟规则，口径改为「≤ 2 分钟 + 一个对账周期」，e2e 留 15 s 容差。
2. T10 改为宿主侧「提交 → 请求离开宿主」中位数差 ≤ 5 ms，加事件循环卡顿 p99 ≤ 10 ms。
3. T1：水位显示最近一次采样；悬停提示为「上下文已用 {n}%（{时间}读取）」。
4. T9 比较完整请求体。
5. AC-16 截断由单测覆盖。
6. AC-19 的 Desktop 部分由主控另开会话实测。
7. `resolveProject` 写入 §5.1 / §5.2（受控例外）。
8. 颜色变量用宿主实际名，`verify` 加门禁（`scripts/host-css-vars.json`）。
9. 主目录软链问题交 Mem0 主控。

仍待主控定：T9 逐字节口径做不到（宿主每次请求写入自己的时间戳与 Web URL），建议改为屏蔽这两项后比较；AC-19 Desktop 部分由主控另行实测。

## 下一步

1. 主控评审分支 `claude/slate-020-m5-5f3479`，合入 main。
2. 用户用 tarball 在自己的 Profile 亲测（不要用 `link:`）：
   ```sh
   cd plugin && npm pack
   dsh plugin --profile desktop add ./lightcheng-dsh-slate-0.2.0.tgz @deepseek-ai/schemastery
   ```
3. 用户明确下令后才发布：
   ```sh
   git push origin main
   gh release create v0.2.0 --target main --title "v0.2.0" --notes-file RELEASE.md
   ```
   Release 触发 `.github/workflows/release.yml`，经 npm OIDC 发布 `@lightcheng/dsh-slate@0.2.0`。发布后按 MARKETPLACE.md 更新 awesome-dsh-plugin 条目。
4. M6（Mem0 `mem0Context` 与「项目背景」「存入记忆」）等 Mem0 主控确认 SPEC §3.6。

## 历史版本

- `v0.1.2`（线上 `latest`）：`ops_bash` 证据核验、Windows 命令匹配。
- `v0.1.1`：失效会话跳转守卫、任务删除、Windows 修复。
- `v0.1.0`：首个公开版本，三平台 CI、npm OIDC、awesome-dsh-plugin PR #17699。
- 旧版本地 0.2.0 草案（工具汇报模型）已被本次重构取代，结果见 TESTING.md 的历史一节。

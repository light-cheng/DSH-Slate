# DSH-Slate · 实施交接

更新时间：2026-11-28  
当前阶段：**`v0.2.0` 已在本地 DeepSeek Harness Desktop 实机链接试用并完成首轮真实体验打磨（`55/55` 单元与并发测试 + `223` 项双语键对齐 + 新增无头 Chromium 脏数据 UI 布局压测 `npm run test:ui-stress` 全绿 + `npm pack --dry-run` 干净），所有改动仅在本地 Git 提交（严禁远端推送/发布）。用户决定先不发版，待在后续真实项目中继续长期使用验证后再决定发布；线上最新已发布版本仍为 `v0.1.2`（npm `@lightcheng/dsh-slate@0.1.2` `latest` + GitHub Release `v0.1.2`）。**

## 从这里开始

```sh
cd /Users/light/Documents/Projects/Agent/DSH-Slate/plugin
npm run build
npm run verify
npm run test:ui-stress
npm pack --dry-run
```

先读 [SPEC.md](SPEC.md) 和本文件。[AGENTS.md](AGENTS.md) 包含编码边界与 DSH 测试隔离规则，[TESTING.md](TESTING.md) 记录 `v0.2.0` 新执行验收矩阵与历史基线区分，[RELEASE.md](RELEASE.md) 与 [MARKETPLACE.md](MARKETPLACE.md) 记录 GitHub Release 联动 npm OIDC 与插件市场提交流程。

## 目录结构

- [plugin/](plugin/)：正式生产插件目录（`package.json` 当前 `version: "0.2.0"`、`private: false`、`MIT` 许可、发布包白名单与 `screenshots.json`，含 `locale/{en,zh}.json`、`docs/plugin-page.{en,zh-CN}.md`、`assets/screenshots/01`–`06`、`README.md`、`README.zh-CN.md`、`RELEASE.md`、`MARKETPLACE.md`、`LICENSE`、`index.js`、`icon.png`、`assets/icon-{dark,light}.png`、`assets/tab-icon-{dark,light}.png`、`src/{domain,evidence,store,prompt,tool,observer,bootstrap,rpc,export,client}.js`、`src/i18n/{en,zh,index}.js`、`src/styles.css`、`lib/client.js`、`scripts/{build,verify,e2e-v02,e2e-dsh,e2e-autoflow}.mjs`、`test/{domain,i18n-export,observer,prompt-bootstrap,rpc,store}.test.mjs`）。
- [.github/workflows/](.github/workflows/)：`ci.yml`（三平台 CI + pack 检查）与 `release.yml`（GitHub Release 触发 OIDC `npm publish`）。
- 根目录发布与文档：[README.md](README.md)、[README.zh-CN.md](README.zh-CN.md)、[RELEASE.md](RELEASE.md)、[MARKETPLACE.md](MARKETPLACE.md)、[LICENSE](LICENSE)、[screenshots.json](screenshots.json)。
- [prototype-plugin/](prototype-plugin/)：早期原型代码（只作历史参考，未修改也未用于生产与打包）。
- [SPEC.md](SPEC.md)：正式需求规格、领域模型与 `AC-01`–`AC-16` 验收标准（v0.2.0 已完成实施与本地验收）。
- [AGENTS.md](AGENTS.md)：编码 Agent 约束与隔离测试约定。
- [direction-approved.md](direction-approved.md)：已批准的原生 DSH 石墨单色视觉基准。
- [TESTING.md](TESTING.md)：`v0.2.0` 全量验收报告、历史正式版本基线与早期原型基线记录。
- [previews/](previews/)：包含本轮 `v02-01-en-light.png`–`v02-06-zh-dark.png` 实测截图，以及历史 `v1-*` / `v2-*` / `v3-*` 与原型基线截图。
- [test-results/](test-results/)：包含本轮 [v02-e2e-report.json](test-results/v02-e2e-report.json) 与 [v02-independent.txt](test-results/v02-independent.txt)，以及历史基线输出。

## 已核实的 DSH `0.2.2-rc.5` 宿主接口与探针结论

1. **工具 JSON Schema 单一类型约束（`assertSupportedJsonSchema` 关键发现）**：DSH `0.2.2-rc.5` 的工具 Schema 校验器 `assertSupportedJsonSchema` 拒绝数组联合类型（如 `type: ['string', 'null']`）。`project_progress_get` 与 `project_progress_report` 的全部 `parameters` 与 `output.schema` 节点必须使用单一字符串 `type`（可空字段通过省略属性而非 `['string', 'null']` 表达），并已在 `test/prompt-bootstrap.test.mjs` 中建立单测护栏。
2. **静态 Prompt + 按需查询（`FR-10`）**：`dsh-slate:project-progress` `systemPrompt.section` 100% 静态化（4 次 `revision` 变更期间 SHA-256 恒为 `fa1be5755145241ad19a22e39924f00aae2a81a21755df0488bfba06e61e6c14`），零 KV-Cache 前缀失效；`project_progress_get` 与 `project_progress_report` 均直接从 `exec.agent` 读取权威 `sessionId` / `cwd`（不接受可伪造参数）。
3. **Host 全局 `session/event` 观察器（`FR-13`）**：通过 `ctx.inject(['sessions'], ...)` 订阅 `sessionCtx.on('session/event', (session, event) => ..., { global: true })`（注意：回调为**双位置参数 `(session, event)`**，`{ global: true }` 避免被 `dsh-scope` 过滤）。入口首行即硬过滤 `tool/call` 与 `tool/result`，不克隆 `session.events`，流式回复期间零写放大；`pendingCalls` 上限 200 并监听 `session/disposed` 清理。
4. **Client 实时运行态与宿主语言探测（`FR-13` / `FR-15`）**：
   - 会话运行态优先读取 `useSessionStatus((s) => s)?.get?.(id)?.running`，无缝回退至 `useSessions((s) => s?.byId)?.[id]?.running === true`。
   - 宿主语言通过可选条件注入 `ctx.inject(['locale'], ...)` 读取 `ctx.locale.getSnapshot().active` 并订阅变更（不列入硬依赖 `export const inject`），结合 `<html lang>` 同步，严格遵循 `localStorage('dsh-slate:locale')` → `ctx.locale` → `<html lang>` → `navigator.language` → `'zh'`。
5. **认证相对路径通信与反代子路径（`FR-12`）**：`0.2.2-rc.5` 仍通过 `ctx.connection.fetch.register('/api/dsh-slate/rpc')` 与 `/api/dsh-slate/events` 复用 `/api` `BrowserAuth`、Host/Origin 校验与 `owner` Peer 鉴权（未认证请求返回 HTTP `401`）；客户端统一改用相对路径 `api/dsh-slate/*`（同时兼容 `/` 与 `/dsh/` 反向代理子路径，反代运行 `dsh web` 需传 `--trusted-host <proxy-host:port>`）；SSE 稳定期间额外 `getState` 轮询为 `0` 次，断线降级按 `3s → 6s → 12s` 退避并在隐藏标签页暂停。
6. **工作区隔离、输出查看与单色视觉**：状态按 `realpath` 隔离在 `${DSH_HOME}/storages/dsh-slate/projects/`（`schemaVersion: 2`，无损读取 v1），输出日志受控存于 `outputs/<hash>/` 并经 `getCheckOutput` 严格防止路径穿越与跨工作区读取；初始栏宽 `420px` 且保留用户手动拖宽（实测 `519px` 跨导航不丢失）；正文 `14px`、辅助 `12px`，全灰阶单色无蓝无绿。

## 本轮 `v0.2.0` 已验证项（仅本地提交，待用户验收）

- **构建、门禁与打包校验**：
  - `cd plugin && npm run build && npm run verify && npm pack --dry-run` 全绿：`lib/client.js`（`166730` bytes），`200` 项中英词典键与占位符 100% 对齐，`6` 组共 `51/51` 单元与并发测试通过，打包预览 `lightcheng-dsh-slate-0.2.0.tgz`（`39` 个文件）清单干净。
- **隔离真实 DSH `0.2.2-rc.5` 全量端到端验收（`node plugin/scripts/e2e-v02.mjs`）**：
  - `AC-01`–`AC-15` 全部 **PASS**（[v02-e2e-report.json](test-results/v02-e2e-report.json)），独立重跑全套测试 `11/11` 通过（[v02-independent.txt](test-results/v02-independent.txt)），浏览器错误 `0`，`~/.dsh/profiles/{desktop,web}/package.json` SHA-256 校验前后完全一致，临时 `.tmp/` 目录已彻底清理。
  - 6 张实测截图已留档至 `previews/v02-01-en-light.png`–`previews/v02-06-zh-dark.png`，并同步刷新 `plugin/assets/screenshots/01`–`06` 与双端 `screenshots.json`。
- **独立 Codex（`gpt-6.1-terra` · `high`）Tarball 全新安装三轮审计 + `v0.1.2 → v0.2.0` 原地升级验证**：
  - 修复了前两轮审计发现的 `FR-05` 省略命令与复合 Shell 掩盖（`;`、`||`、管道、`set +e`、`(...)`、`{...}`、`bash -c`、`#` 注释、`--help` 非执行参数、`cat`/`node -e`）绕过及英文界面动态中文残留；第三轮复测确认 **0 个 P0/P1/P2 产品缺陷**。
  - 在全隔离环境中完成真实 `0.1.2` tarball → 生成真实 v1 状态 → 原地升级 `0.2.0` tarball → 英文界面无中文残留渲染并无损升级至 `schemaVersion: 2` 实机验证。
- **文档与版本收口（`FR-17` / `AC-16`）**：
  - `plugin/package.json` 升版至 `0.2.0`；根目录与 `plugin/` 双语 `README`、`docs/plugin-page.{en,zh-CN}.md`、`RELEASE.md`、`TESTING.md`、`SPEC.md` 状态头及本文件全部同步完成。
- **本机 Desktop 实机试用暴露并已修复的 6 项真实体验缺陷**：
  1. **Desktop `dsh-app://app/` 自定义协议识别修复（P0）**：Electron 桌面端运行在 `dsh-app://app/`（而非 `http:`/`https:`）；原 `/^https?:/` 判断误把 Desktop 的 `isLiveHttp` 判为 `false`，导致 Desktop 隐藏了全部「新建会话修复」按钮并禁用实时 SSE 推送。现已放行 `http:` / `https:` / `dsh-app:` 并在 `test/i18n-export.test.mjs` 补齐协议回归测试。
  2. **检查记录与实测区防“糊成一坨”排版收敛**：`attachObservedCheck` 长命令标题自动压缩至 ≤72 字；全侧栏彻底禁止 `word-break: break-all`（写入 `scripts/verify.mjs` 硬门禁），补齐词边界换行、标题 2 行截断、动态 3 行截断与限高滚动命令/摘要框。
  3. **被动观察器真实探测噪声过滤**：新增 `isPureInspectionCommand`，过滤 `ls`/`grep`/`rg`/`mdfind`/`if`/`for`/`xcodebuild -version`/`go version`/`node -e`/`python3 -c`/`shasum` 等只读环境探测失败，不再污染「最近实测（未归档）」。
  4. **单条记录清理与即时交互反馈**：补齐 `deleteCheck`、`deleteIssue` 两步确认删除（含孤立输出清理）；补齐顶部「刷新」加载/成功反馈条与「快速初始化」`初始化中…` 状态。
  5. **任务派发闭环（支持新建或复用已有会话）**：新增 `dispatchTaskSession` RPC 与行内会话选择器，支持将未验收任务派发至「新建会话」、当前会话或同工作区其他活跃会话（合并三路会话源，Host 严格校验归属与未归档状态），并在「+ 新建任务」表单提供「创建并派发」。
  6. **新增真实无头 Chromium 脏数据 UI 压测 `npm run test:ui-stress`**（[ui-stress-test.mjs](plugin/scripts/ui-stress-test.mjs)）：零 Token、约 11 秒完成 420px/360px、中/英、浅/深色下的溢出/高度/劈词/单色/交互/持久化硬断言。

## 本地试用环境说明

- 本机 `~/.dsh/profiles/desktop` 当前已链接至 `link:/Users/light/Documents/Projects/Agent/DSH-Slate/plugin`（`v0.2.0` 开发版），后续在真实项目中即可直接持续试用；如需随时退回线上稳定版，可执行 `dsh plugin --profile desktop add @lightcheng/dsh-slate@0.1.2`。
- 本地演示沙盒项目保留在 `.live-test/slate-playground/`（已被 `.gitignore` 忽略），不需要时可直接删除。

## 历史已发布版本归档

- **`v0.1.2`**（线上 `latest`）：GitHub Release `v0.1.2` + npm `@lightcheng/dsh-slate@0.1.2`，补齐 `ops_bash` / `dsh-ops` 证据核验与 Windows `icacls` 引号/斜杠匹配，已在 Windows 桌面端实机验证。
- **`v0.1.1`**：失效/已归档会话跳转守卫、行内二次确认删除任务、Windows 路径与盘符兼容及 `store.mutate` 异常队列修复。
- **`v0.1.0`**：首个公开正式版，完成 GitHub 公开仓库、三平台 CI、npm OIDC Trusted Publishing 与 `awesome-dsh-plugin` PR #17699 提交。

## 下一步（用户亲自验收与发布清单）

1. **本地验收（推荐在隔离临时或本地 Profile 中试用 `v0.2.0`）**：
   - 检查本轮截图 `previews/v02-01-en-light.png`–`previews/v02-06-zh-dark.png` 与 `git log -n 2 --stat`。
   - 如需在本地桌面端或隔离环境亲自体验，可执行 `dsh plugin --profile desktop add link:"/Users/light/Documents/Projects/Agent/DSH-Slate/plugin"`（或使用临时 `DSH_HOME`）。
2. **确认验收通过后再执行远端发布（本轮严格未执行以下任何命令）**：
   ```sh
   git push origin main
   gh release create v0.2.0 --target main --title "v0.2.0" --notes-file RELEASE.md
   ```
   创建 `v0.2.0` GitHub Release 后，`.github/workflows/release.yml` 会通过 npm OIDC Trusted Publishing 自动发布 `@lightcheng/dsh-slate@0.2.0` 至 npm `latest`。

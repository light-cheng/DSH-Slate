# DSH-Slate

[English](README.md) | **简体中文**

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="plugin/assets/icon-dark.png" />
    <img src="plugin/assets/icon-light.png" width="96" height="96" alt="DSH-Slate 图标" />
  </picture>
</p>

DeepSeek Harness（DSH）的会话状态面板，按项目归并：哪些会话需要你、哪些在运行、哪些刚完成。界面在右侧栏「项目」Tab，以及输入框旁的一行灰字。

仓库：<https://github.com/light-cheng/DSH-Slate> · npm：[`@lightcheng/dsh-slate`](https://www.npmjs.com/package/@lightcheng/dsh-slate)

Slate 不调用模型。它不注册工具，不往系统提示词或对话里加任何内容，因此不影响前缀缓存。它只读取宿主事件和本机已有的会话记录。

## 显示什么

- **当前项目：**你设定的目标与验收标准（按项目保存，可就地编辑）、需要你处理的会话，以及本项目的其他会话（运行中、近期完成、空闲）。
- **全部：**所有项目的会话，分成「需介入」「运行中」「近期完成」三组。
- **每个会话两行：**标题，以及眼下最要紧的一句：待审批的命令、待回答的问题、报错、未通过的检查（`exit 1 · npm test`）、当前待办、上下文折叠或最近进展。
- **详情：**最近的检查记录和完整输出（可复制，最多 64 KiB，密钥已遮盖）、改动文件、待办和折叠。测试未通过的会话可以「新建会话修复」；空闲或已完成的会话可以「发给这个会话…」。点击会话会打开它，并保持「项目」Tab 打开。
- **底部栏：**一句短状态，例如 `1 待审批`、`2 运行中`。新提示停留 8 秒后收进悬停浮窗的「最近」列表；你看着的时候有会话完成，图标会闪一下冰蓝。

所有工作区的会话都在其中，包括其他 DSH 进程和 `dsh headless` 跑的会话。同一仓库的多个 worktree 算一个项目，命名方式与 DSH-Mem0 的项目 chip 相同。在用户主目录或 DSH 默认工作区里的会话归入「未归属项目」。机器维护的会话（如 `[dsh-mem0:delegated review]`）、子代理、空白草稿和已归档会话不显示。

![This project, English, light](plugin/assets/screenshots/01-project-en-light.png)

![All, with a failing session's details, English, dark](plugin/assets/screenshots/02-all-en-dark.png)

![当前项目，中文，浅色](plugin/assets/screenshots/03-project-zh-light.png)

![全部，中文，深色](plugin/assets/screenshots/04-all-zh-dark.png)

![底部栏悬停浮窗](plugin/assets/screenshots/05-dock-card-en-light.png)

![设置页，中文，浅色](plugin/assets/screenshots/06-settings-zh-light.png)

## 如何保持最新

- 本 DSH 进程内会话的审批、提问、报错和轮次结束，1 秒内更新。
- 全部会话默认每 60 秒核对一次（可选 10 秒 / 30 秒 / 60 秒 / 5 分钟 / 手动），只在有 DSH 窗口处于前台时进行。刷新按钮会立即核对。
- 「未通过的检查」指真实的测试或构建命令以非零退出码结束。掩盖退出码的命令（`npm test || true`）或失败的 `ls` 不算。
- 不会向模型发送任何内容，也没有打开它的开关。

## 与 DSH-Strata、DSH-Mem0 联动

两者都是可选的；只装 Slate 也完整可用。

| 已安装 | Slate 里的变化 |
|---|---|
| [DSH-Strata](https://github.com/light-cheng/dsh-strata) | 其他活跃会话的上下文用量达到 65%（琥珀色）、75%（红色）时显示在该行。上下文折叠出现在详情里（只显示主题，不显示摘要正文）。 |
| [DSH-Mem0](https://github.com/light-cheng/DSH-Mem0) | 项目身份使用同一套规则（vendor 的 `project-scope.js`），项目名与 Mem0 项目 chip 一致。项目背景和「存入记忆」在后续版本提供。 |
| 都没装 | 相应部分不出现，不留空白占位。 |

## 安装

| DSH 运行方式 | 命令 |
|---|---|
| 桌面应用 | `dsh plugin --profile desktop add @lightcheng/dsh-slate` |
| `dsh web` | `dsh plugin --profile web add @lightcheng/dsh-slate` |

试用本地构建时请安装 tarball：

```sh
cd plugin
npm pack
dsh plugin --profile web add ./lightcheng-dsh-slate-0.2.0.tgz
```

用 `link:` 安装时，设置页的 schema 加载不到（可选 peer `@deepseek-ai/schemastery` 无法从链接目录解析），设置会退回默认值。请用 tarball 或 npm 包。

`dsh` 不在 `PATH` 里时：macOS 用 `"/Applications/DeepSeek Harness.app/Contents/Resources/runtime/cli/bin/dsh"`，Windows 用 `"%LOCALAPPDATA%\Programs\DeepSeek Harness\resources\runtime\cli\bin\dsh.cmd"`。需要 DSH `0.2.2-rc.5` 及以上。安装后重启 DSH。在反向代理的子路径（如 `/dsh/`）下运行时，启动 `dsh web` 要带 `--trusted-host <代理主机:端口>`。

**看不到 Tab？**确认装进了你在用的 Profile（桌面应用是 `desktop`，`dsh web` 是 `web`），`~/.dsh/profiles/<profile>/package.json` 里有 `@lightcheng/dsh-slate`，然后重启 DSH 并展开右侧栏。

## 设置

在 DSH 的「插件 → Slate」：

| 设置 | 取值 | 默认 |
|---|---|---|
| 刷新频率 | 10 秒 / 30 秒 / 60 秒 / 5 分钟 / 手动 | 60 秒 |
| 近期完成保留 | 2 小时 / 24 小时 / 3 天 | 24 小时 |
| 在底部栏显示 | 开 / 关 | 开 |
| 底部栏显示详情 | 开 / 关 | 关 |
| 显示上下文用量（DSH-Strata） | 开 / 关，装了 Strata 才出现 | 开 |

点「保存」后生效，无需重启。「恢复默认」会再确认一次。

## 从 0.1.x 升级

0.2.0 移除了 `project_progress_*` 工具、系统提示词段和任务看板。Slate 第一次见到某个项目时，会把你在 0.1.x 手填的目标和验收标准复制到新的状态里（标记为来自旧版）。`$DSH_HOME/storages/dsh-slate/projects/` 下的旧文件不会被改动，在「插件 → Slate → 旧版记录」里可以把任意一份复制为 Markdown（不含本机路径）。

## 工作原理

```text
DSH 宿主（本进程）                            其他进程 / 更早的会话
  session/event（审批、轮次、工具）             会话列表 · projcache · 会话日志（zstd）
            │ 实时，< 1 秒                                  │ 每 60 秒核对（仅前台窗口）
            └──────────────┬────────────────────────────────┘
                           ▼
              会话索引 → 状态机 → 项目身份（与 Mem0 同一规则）
                           │
                           ▼
              快照（≤ 64 KiB，不含路径）── SSE api/dsh-slate/events ─┐
              RPC api/dsh-slate/rpc（目标、详情、输出、修复、派发）──┤
                                                                     ▼
                                「项目」Tab · 底部栏 · 设置页（每个窗口一条连接）
```

状态存放在 `$DSH_HOME/storages/dsh-slate/v3/`（按项目保存的目标、项目名索引和会话缓存）。RPC 与 SSE 走 DSH 已鉴权的 `/api` 路由，未认证请求返回 401。

## 开发

```sh
cd plugin
npm run build            # src/ → lib/client.js
npm run verify           # 构建、i18n 键集一致、门禁 X1–X15（静态部分）、单元测试
npm run test:ui-stress   # 真实 DSH web 上的无头 Chromium：360/420/600 px × 中/英 × 浅/深
node scripts/dock-ui-test.mjs   # 临时 DSH 上的底部栏与设置页
node scripts/e2e-020.mjs        # 临时 DSH_HOME 上的实机验收（会调用模型）
node scripts/trio-020.mjs       # 与 DSH-Strata、DSH-Mem0 的联合测试（会调用模型）
npm pack --dry-run
```

浏览器脚本需要 Playwright：在 `plugin/` 里安装，或用 `PLAYWRIGHT_ENTRY` 指向 `playwright/index.mjs`。实机脚本在 `.test-runtime/` 下新建临时 `DSH_HOME`、`HOME` 和 Profile，绑定 `127.0.0.1` 随机端口，结束后全部删除，不碰 `~/.dsh`。最新结果见 [TESTING.md](TESTING.md)，需求见 [SPEC.md](SPEC.md)，发版见 [RELEASE.md](RELEASE.md) / [MARKETPLACE.md](MARKETPLACE.md)。

## 许可证

[MIT](LICENSE)

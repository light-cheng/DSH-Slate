# DSH-Slate

[English](https://github.com/light-cheng/DSH-Slate/blob/main/README.md) | **简体中文**

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="https://raw.githubusercontent.com/light-cheng/DSH-Slate/main/plugin/assets/icon-dark.png" />
    <img src="https://raw.githubusercontent.com/light-cheng/DSH-Slate/main/plugin/assets/icon-light.png" width="96" height="96" alt="DSH-Slate 图标" />
  </picture>
</p>

DeepSeek Harness（DSH）的会话状态面板，按项目归并：哪些会话需要你、哪些在运行、哪些刚完成。界面在右侧栏「项目」Tab，以及输入框旁的一行灰字。

Slate 不调用模型。它不注册工具，不往系统提示词或对话里加任何内容，只读取宿主事件和本机的会话记录。

## 显示什么

- **当前项目：**你设定的目标与验收标准（按项目保存，可就地编辑）、需要你处理的会话，以及本项目的其他会话（运行中、近期完成、空闲）。
- **全部：**所有项目的会话，分成「需介入」「运行中」「近期完成」三组。
- **每个会话两行：**标题，以及眼下最要紧的一句：待审批的命令、待回答的问题、报错、未通过的检查（`exit 1 · npm test`）、当前待办、上下文折叠或最近进展。
- **详情：**最近的检查记录和完整输出（可复制，最多 64 KiB，密钥已遮盖）、改动文件、待办和折叠。测试未通过的会话可以「新建会话修复」；空闲或已完成的会话可以「发给这个会话…」。
- **底部栏：**一句短状态，例如 `1 待审批`、`2 运行中`。新提示停留 8 秒后收进悬停浮窗的「最近」列表；你看着的时候有会话完成，图标会闪一下冰蓝。

所有工作区的会话都在其中，包括其他 DSH 进程和 `dsh headless` 跑的会话。同一仓库的多个 worktree 算一个项目，命名方式与 DSH-Mem0 的项目 chip 相同。在用户主目录或 DSH 默认工作区里的会话归入「未归属项目」。

## 如何保持最新

- 本 DSH 进程内会话的审批、提问、报错和轮次结束，1 秒内更新。
- 全部会话默认每 60 秒核对一次（可选 10 秒 / 30 秒 / 60 秒 / 5 分钟 / 手动），只在有 DSH 窗口处于前台时进行。刷新按钮会立即核对。
- 不会向模型发送任何内容，也没有打开它的开关。

## 与 DSH-Strata、DSH-Mem0 联动

两者都是可选的。装了 [DSH-Strata](https://github.com/light-cheng/dsh-strata) 时，其他活跃会话的上下文用量达到 65%（琥珀色）和 75%（红色）会显示在该行，上下文折叠会出现在详情里。项目名与 [DSH-Mem0](https://github.com/light-cheng/DSH-Mem0) 的规则一致。缺任何一个时，相应部分直接不出现。

## 安装

| DSH 运行方式 | 命令 |
|---|---|
| 桌面应用 | `dsh plugin --profile desktop add @lightcheng/dsh-slate` |
| `dsh web` | `dsh plugin --profile web add @lightcheng/dsh-slate` |

试用本地构建时请安装 tarball（在 `plugin/` 里执行 `npm pack`，再 `dsh plugin --profile <名字> add ./lightcheng-dsh-slate-<版本>.tgz`）。用 `link:` 安装时设置页的 schema 加载不到，设置会退回默认值。

`dsh` 不在 `PATH` 里时：macOS 用 `"/Applications/DeepSeek Harness.app/Contents/Resources/runtime/cli/bin/dsh"`，Windows 用 `"%LOCALAPPDATA%\Programs\DeepSeek Harness\resources\runtime\cli\bin\dsh.cmd"`。需要 DSH `0.2.2-rc.5` 及以上。安装后重启 DSH。

## 设置

在 DSH 的「插件 → Slate」：刷新频率、已完成会话在「近期完成」里保留多久、底部栏及其详情、Strata 上下文用量显示。点「保存」后生效，无需重启。

## 从 0.1.x 升级

0.2.0 移除了 `project_progress_*` 工具和任务看板。你手填的目标和验收标准会按项目迁移一次。`storages/dsh-slate/projects/` 下的旧文件原样保留，在「插件 → Slate → 旧版记录」里可以把任意一份复制为 Markdown。

源码、问题反馈与更新说明：<https://github.com/light-cheng/DSH-Slate> · [MIT](https://github.com/light-cheng/DSH-Slate/blob/main/LICENSE)

# DSH-Slate

[English](https://github.com/light-cheng/DSH-Slate/blob/main/README.md) | **简体中文**

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="https://raw.githubusercontent.com/light-cheng/DSH-Slate/main/plugin/assets/icon-dark.png" />
    <img src="https://raw.githubusercontent.com/light-cheng/DSH-Slate/main/plugin/assets/icon-light.png" width="96" height="96" alt="DSH-Slate 图标" />
  </picture>
</p>

放在 DeepSeek Harness（DSH）右侧栏中的**工作区级「项目进度」交付驾驶舱插件**（**项目进度** / **Project Progress**）。

仓库：<https://github.com/light-cheng/DSH-Slate>

## v0.2.0 新增能力

- **KV-Cache 友好的静态 Prompt + `project_progress_get`**：系统提示段 `dsh-slate:project-progress` 在状态变更过程中保持 100% 静态（零前缀缓存失效），配合按需查询工具 `project_progress_get` 在会话需要时读取权威 `taskId`、项目验收标准、未通过检查与开放问题。
- **完整测试输出查看器（`outputRef`）**：点击任意验收记录或被动实测项的 **查看输出**，在单色可滚动日志面板中查看完整落盘输出，支持一键复制、`64 KiB` 截断提示及严格的工作区路径越界防护（`getCheckOutput`）。
- **轻量被动实测感知与实时运行态**：零 token 捕获未主动汇报的测试、构建、检查或失败壳命令，归入 **最近实测（未归档）** 并展示真实退出码，支持一键 **关联到任务**（`verifiedBy: 'evidence'`）、**查看输出** 与 **忽略**；正在执行的任务同步展示低饱和石墨色 **运行中** 指示。
- **侧栏行动闭环**：失败检查与待修问题均支持一键 **新建会话修复**，并支持手动 **+ 新建任务**、编辑任务标题、**进行中 / 全部 / 已验收** 筛选、≥3 条已验收任务自动折叠与 **归档 / 取消归档**。
- **完整中英双语界面**：顶栏即时 **中 / EN** 切换与宿主语言自动识别（`localStorage` → DSH `ctx.locale` → `<html lang>` → `navigator.language`）。
- **Markdown 交付摘要导出**：一键 **复制摘要** 区分真实退出码 0 证据通过与人工确认、列出未解与已解问题，不含项目总完成度百分比，不泄露本机用户目录路径。
- **反向代理子路径与零轮询 SSE**：相对路径 `api/dsh-slate/*` 同时适配 `/` 与 `/dsh/` 反代子路径（DSH `0.2.2-rc.5` 反代请传 `--trusted-host <proxy-host:port>`）；SSE 稳定建连期间额外 `getState` 轮询为 `0` 次，异常降级自动指数退避（`3s → 6s → 12s`）并在隐藏标签页暂停。

## 核心基础能力

- **工作区隔离与跨进程安全存储（`schemaVersion: 2`）**：按 `realpath` 规范化工作区路径分库保存在 `${DSH_HOME}/storages/dsh-slate/projects/`，配合进程内串行队列、`O_EXCL` 跨进程锁与原子写入，无损兼容 v1 状态文件。
- **完成不等于验收通过（`FR-05` 真实证据核对）**：直接从 `exec.agent` 读取权威 `sessionId` 与 `cwd`，核对本会话真实命令执行与退出码 `0`（兼容内置 `bash`/`pwsh`/`shell` 与 `dsh-ops` `ops_bash` 及 Windows 引号/反斜杠归一化匹配）。
- **0 token 工作区线索与一键「快速初始化」**：空项目零消耗读取本地 Git 与真实历史会话列表，支持受控单步快速初始化。
- **手动覆盖保护、安全删除与原生石墨单色视觉**：手动编辑防覆盖并支持 **恢复会话汇报**；过期任务行内二次确认删除；会话跳转前校验存活与归档状态；沿用 `--dsw-*` 原生单色与约 `420px` 初始栏宽（不覆写用户拖动宽度）。

## 界面一览

![空项目零 token 线索与快速初始化](https://raw.githubusercontent.com/light-cheng/DSH-Slate/main/plugin/assets/screenshots/03-empty-bootstrap.png)

![英文浅色单色总览](https://raw.githubusercontent.com/light-cheng/DSH-Slate/main/plugin/assets/screenshots/01-light-overview.png)

![英文深色单色总览](https://raw.githubusercontent.com/light-cheng/DSH-Slate/main/plugin/assets/screenshots/02-dark-overview.png)

![被动实测感知与任务驾驶舱](https://raw.githubusercontent.com/light-cheng/DSH-Slate/main/plugin/assets/screenshots/04-edit-neutral.png)

![失败检查详情与完整输出查看器](https://raw.githubusercontent.com/light-cheng/DSH-Slate/main/plugin/assets/screenshots/05-evidence-detail.png)

![中文浅色筛选、手动建卡与已验收自动折叠](https://raw.githubusercontent.com/light-cheng/DSH-Slate/main/plugin/assets/screenshots/06-navigation.png)

## 安装方式

### `desktop` 与 `web` Profile 安装对照表

| 使用方式 | 目标 Profile | 从 npm 安装 | 从本地目录链接安装 |
|---|---|---|---|
| **DeepSeek Harness 桌面端应用** | `desktop` | `dsh plugin --profile desktop add @lightcheng/dsh-slate` | `dsh plugin --profile desktop add link:"$(pwd)"` |
| **独立浏览器服务（`dsh web`）** | `web` | `dsh plugin --profile web add @lightcheng/dsh-slate` | `dsh plugin --profile web add link:"$(pwd)"` |
| **两者同时使用** | `desktop` 与 `web` | 分别执行以上两条命令 | 分别执行以上两条命令 |

未将 `dsh` 加入 `PATH` 时可直接指定可执行文件路径：

- **macOS**：
  ```sh
  "/Applications/DeepSeek Harness.app/Contents/Resources/runtime/cli/bin/dsh" plugin --profile desktop add @lightcheng/dsh-slate
  ```
- **Windows（PowerShell / cmd）**（若已将内置 CLI 加入 `PATH` 也可直接用 `dsh`）：
  ```cmd
  "%LOCALAPPDATA%\Programs\DeepSeek Harness\resources\runtime\cli\bin\dsh.cmd" plugin --profile desktop add @lightcheng/dsh-slate
  ```

在反向代理子路径（如 `/dsh/`）下运行 `dsh web` 时，请为 DSH `0.2.2-rc.5` 传入 `--trusted-host <proxy-host:port>`。

### 30 秒自检：装完看不到「项目进度」标签页？

1. **核对 Profile（`desktop` vs `web`）**：桌面端应用读取 `--profile desktop`，`dsh web` 读取 `--profile web`。
2. **检查 Profile 依赖**：打开 `~/.dsh/profiles/<desktop|web>/package.json`（Windows：`%USERPROFILE%\.dsh\profiles\<desktop|web>\package.json`），确认 `@lightcheng/dsh-slate` 已写入 `dependencies`。
3. **重启 DSH 并刷新页面**：出现 `restart-required` 提示时请彻底重启 DeepSeek Harness（或重启 `dsh web`）并刷新浏览器标签页。
4. **确认宿主版本**：运行 `dsh --version` 确认版本 `>= 0.2.2-rc.5`，进入任意工作区会话后展开右侧栏即可看到标签页。

## 常用命令

```sh
npm run build       # 构建 lib/client.js
npm run verify      # 构建并运行全部校验（185 项双语键/单色/元数据）与 6 组共 49 项单测及并发测试
npm pack --dry-run  # 检查发布包内容
```

## 开源许可

[MIT](https://github.com/light-cheng/DSH-Slate/blob/main/LICENSE)

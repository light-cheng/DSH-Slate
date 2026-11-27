# Slate 项目进度

位于 DeepSeek Harness 右侧栏的工作区级**「项目进度」交付驾驶舱**（**项目进度** / **Project Progress**）。将多会话之间的项目目标、验收标准、任务推进、真实命令测试输出、被动实测捕获与待修问题沉淀为按工作区隔离的持久石墨单色视图。

## v0.2.0 新增能力

- **KV-Cache 友好的静态 Prompt + `project_progress_get`**：系统提示段在状态变更期间保持 100% 静态（零前缀缓存失效），配合按需查询工具 `project_progress_get` 读取权威任务与问题 ID。
- **完整测试输出查看器（`outputRef`）**：在单色可滚动日志查看器中按需查阅并复制完整落盘输出，支持 `64 KiB` 截断提示与严格的工作区路径越界防护。
- **轻量被动实测感知与实时运行态**：零 token 捕获未主动汇报的测试、构建或失败命令至 **最近实测（未归档）**，支持一键 **关联到任务**（写入真实证据）、**查看输出** 与 **忽略**，并在活跃任务上展示低饱和石墨色 **运行中** 指示。
- **侧栏行动闭环**：失败检查与待修问题支持一键 **新建会话修复**；支持手动 **+ 新建任务**、编辑任务标题、**进行中 / 全部 / 已验收** 筛选、≥3 条已验收任务自动折叠及 **归档 / 取消归档**。
- **中英双语界面与 Markdown 交付导出**：顶栏即时 **中 / EN** 切换并自动跟随宿主语言（`localStorage` → DSH `ctx.locale` → `<html lang>` → `navigator.language`）；一键 **复制摘要** 清晰区分真实退出码 0 证据与人工确认，不含项目总完成度百分比与本机用户目录路径。
- **反向代理子路径与零轮询 SSE**：相对路径 `api/dsh-slate/*` 同时兼容 `/` 与 `/dsh/` 反代前缀（DSH `0.2.2-rc.5` 反代请传 `--trusted-host <proxy-host:port>`），SSE 建连稳定期间额外 `getState` 轮询为 `0` 次。

## 安装对照（`desktop` vs `web` Profile）

| 使用方式 | Profile | 安装命令 |
|---|---|---|
| DeepSeek Harness 桌面端应用 | `desktop` | `dsh plugin --profile desktop add @lightcheng/dsh-slate` |
| 独立浏览器服务（`dsh web`） | `web` | `dsh plugin --profile web add @lightcheng/dsh-slate` |

未将 `dsh` 加入 `PATH` 时的可执行文件路径示例：
- **macOS**：`"/Applications/DeepSeek Harness.app/Contents/Resources/runtime/cli/bin/dsh"`
- **Windows**：`"%LOCALAPPDATA%\Programs\DeepSeek Harness\resources\runtime\cli\bin\dsh.cmd"`（或已加入 `PATH` 的 `dsh`）

## 30 秒自检（装完看不到「项目进度」标签页）

1. 核对目标 Profile：桌面端需安装到 `desktop`，`dsh web` 需安装到 `web`。
2. 检查 `~/.dsh/profiles/<desktop|web>/package.json` 是否已包含 `@lightcheng/dsh-slate`。
3. 如提示 `restart-required`，彻底重启 DeepSeek Harness（或 `dsh web`）并刷新浏览器标签页。
4. 确认宿主版本 `>= 0.2.2-rc.5`，进入任意工作区会话并展开右侧栏。

完整文档、界面截图、问题反馈和发布说明：https://github.com/light-cheng/DSH-Slate

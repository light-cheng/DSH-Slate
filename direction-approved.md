# 设计方向选择与视觉基准

## 已批准的视觉演进路径

1. **结构基准（项目简报型）**：采用纵向任务执行轴、清晰的项目目标首部、任务优先级与下一交付物层级，将完成状态与验收记录分开呈现。
2. **原生 DSH 适配**：对齐 DSH 宿主默认交互密度，请求约 `420px` 初始栏宽；使用 `--dsw-font-family` 与 `--dsh-content-font-size`（正文 `>= 14px`，辅助信息 `12–13px`）；颜色全部读取 `--dsw-*` 语义变量并适配浅色与深色模式，放弃早期独立纸面背景与衬线字体。
3. **石墨单色定稿**：
   - **去绿与灰阶编辑**：去掉绿色，整体采用石墨单色；编辑区（滑杆、输入框、下拉、保存按钮）和交互悬停态均保持灰阶，不使用蓝色。
   - **克制的状态标记**：已验收使用「✓」和深色实心圆点，未完成使用灰点，普通完成降低灰色层级；红色仅用于失败与严重问题，黄色仅用于等待或阻塞；所有状态均配套文字或符号，不单靠颜色区分。
   - **顶部行动汇总**：不展示项目总完成度百分比；顶部聚合进行中、待验收、待修问题计数，以及「优先处理」与「最近通过」入口（无对应数据时收起）。

## 最终视觉基线截图（历史原型留档）

以下 5 张截图保存在 `previews/`，作为 `plugin/` 重写客户端样式与布局的视觉对齐基线：

- 浅色单色基线：[mono-light.png](previews/mono-light.png)
- 深色单色基线：[mono-dark.png](previews/mono-dark.png)
- 顶部行动汇总与任务轴：[details-01-overview.png](previews/details-01-overview.png)
- 灰阶编辑区状态：[details-02-edit-neutral.png](previews/details-02-edit-neutral.png)
- 会话导航与标签切换：[details-03-navigation.png](previews/details-03-navigation.png)

## 0.2.0 定稿方向（2026-11-28 批准）

本节取代上文「顶部行动汇总」「纵向任务执行轴」等 0.1.x / 本地 0.2（schemaVersion 2）的结构基准；上文的石墨单色、灰阶编辑、红黄语义仍然有效。细节以 [SPEC.md](SPEC.md) 为准。

| 编号 | 定稿内容 |
|---|---|
| D3 | 图标采用 S1「刻度轨道」：三条透明度递增的横向轨道加右侧脉搏节点。64×64 卡片图标为冰白渐变底卡 `#ffffff → #dbeafe`、深石板墨色图形 `#0f172a → #1e3a5f`；18px Dock / Tab glyph 单色 `fill="currentColor"`（SPEC §4.10） |
| D4 | 形态是纯右侧栏 Tab「项目」/ `Projects`：顶部一行 32px，含 `当前项目 / 全部` 分段按钮、「更新于 …」与刷新按钮。不注册左侧导航或独立大页，不往消息流和会话头部注入内容 |
| D5 | `当前项目` 四段：锁定目标、需介入、会话列表、项目背景（Phase 2）。`全部` 为可折叠三态分组：需介入、运行中、近期完成；空分组隐藏，`idle` 不进 `全部`。会话行固定 2 行、高 54±1px |
| D6 | Dock 挂在 `conversation.composer.dock`，`order: 0`（排在 Mem0 `-1`、Strata `-0.5` 之后）。无边框、无背景、灰字 11px；短句 ≤12 汉字宽（英文 ≤16 字符），数字在前，不带产品名；完整句驻留 8 秒 |
| D8 | 主体只用石墨灰阶。家族冰蓝只用于 18px Dock glyph 在出现新的「运行中 → 已完成」时闪动：深色 `#7dd3fc`，浅色 `#38bdf8`，仅允许出现在 `.slate-glyph.is-success` 选择器 |

### §4.1 全局视觉约束

- 颜色只用宿主 token：`--dsw-alias-label-{primary,secondary,tertiary,quaternary}`、`--dsw-alias-border-l{1,2,3}`、`--dsw-alias-bg-layer-{1,2,3}`、`--dsw-alias-state-error`、`--dsw-alias-state-warning`；字体用 `--dsw-font-family`。
- 不使用绿色；主体不使用任何蓝色（冰蓝例外见 D8）。
- 红色只用于 `error` / `failing` 和 ≥75% 的上下文水位；黄色只用于 `approval` / `question` / `interrupted` 和 ≥65% 的水位。
- 状态必须同时有文字或图形，不能只靠颜色区分。
- 字号：会话标题 14px；第 2 行、时间、辅助信息 12px；Dock 11px。
- 首次打开请求一次 420px 栏宽，之后不覆盖用户拖动，不提供宽度设置项。
- 全局禁止 `word-break: break-all`，长词用 `overflow-wrap: anywhere` 加单行省略。
- 支持 `prefers-reduced-motion`：关闭所有动效，颜色语义不变。
- 不画进度条，不显示项目总完成度百分比。

### 原型的地位

`.scratch/v0.2.0-spec-prototype.html`（未纳入 git）只作视觉参考；与 SPEC 冲突时一律以 SPEC 为准。已知冲突：原型设置页页首的图标已被 SPEC §4.9.1 否决——设置页页首只有标题 `Slate` 与一行灰色说明，不放图标、插图、hero 或渐变。

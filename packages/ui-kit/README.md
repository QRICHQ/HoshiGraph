# @hoshigraph/ui-kit

React 的 DOM 层：插槽、默认组件与默认主题（D156、D159、D160）。

- `UiRoot`：`overlay`、`dialog`、`hud`、`system` 四层，按插槽名的前缀分层；渲染运行器给出的 `mounted`（等待中的指令挂载的插槽）与 `shell`（外壳自己的界面，例如快捷菜单、存读档）。props 为 `null` 的插槽不显示。
- 根节点按视口缩放，并输出 `--hg-scale`、`--hg-visible-*`、`--hg-safe-*` 等 CSS 变量，锚定规则写在主题 CSS 中（05 §2.3）。
- `UiHost`（React 上下文）：引擎时钟 `clock`、当前帧模式 `mode()`、执行文内指令的 `inline()`、外壳动作（存档、读档、回退、历史记录，以及快进 / 自动：`playMode()` 读取当前模式，`toggle('skip' | 'auto')` 切换，两者互斥，D182）。组件用 `useNow()` 订阅逻辑刻。
- 默认组件：`Textbox`（逐字显示，显示到 `{~动作}`、`{@指令}` 时触发；读档或回滚后已越过的位置不重播）、`Choice`（含限时倒计时条）、`QuickMenu`（回退、历史、快进、自动、存档、读档；快进与自动按下时高亮）、`SaveLoad`、`Backlog`（`system.backlog`，D181：从旧到新排列，打开时停在最新一条；识别 std-vn 的 `say`、`choice`（标出所选项）与 `input`，其余种类显示 `show.text` 或种类名；点击条目回到那里）。
- `reveal(runs, elapsed, complete)` 是逐字显示的纯函数，替换组件可以直接复用。
- 默认主题：`@hoshigraph/ui-kit/default.css`。只对 `transform` 与 `opacity` 做动画，不使用 `backdrop-filter`（01 §8）。

插槽的 props 类型定义在 `@hoshigraph/plugin-sdk`（`TextboxProps`、`ChoiceProps`、`BacklogProps` 等）。

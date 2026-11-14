# @hoshigraph/stage

PixiJS 舞台：层栈中的 Canvas 层（`stage`、`fg`）、调和器、转场、动作与占位图（D156–D158、D162）。

- `Reconciler`（`src/present.ts`）是纯逻辑：输入渲染帧（节点、意图、模式），按逻辑刻采样出画面。不依赖 Pixi，可以在 Node 中测试。
  - `live`：节点变化且本批有它的转场意图才播放转场；`move` 意图补间位置；动作按采样函数叠加偏移。
  - `restore`：直接应用目标，清除进行中的转场、动作与屏幕效果。
  - 键以 `/*` 结尾的转场作用于整个舞台：渲染层先冻结旧画面，再按 `fade`（经过黑场）或 `dissolve`（交叉溶解）过渡。
  - 节点的 `motions` 是局部动作名（例如角色定义中的 `peek: preset:peek_from_side`），先于全局动作注册表解析。
- `Stage`（`src/stage.ts`）把采样结果同步到 Pixi：按视口缩放与黑边、背景 `fit: 'cover'` 覆盖可见区域、分层立绘叠图。不使用 Pixi 的 ticker，由运行器每帧调用 `render(frame)`。
- 素材通过 `AssetLookup`（逻辑名 → URL）解析；`black`、`white`、`#rrggbb` 是纯色。找不到时：背景显示棋盘格，立绘显示角色主题色的剪影框，开发模式下每个名字报告一次。分层立绘的 `base` 层可以缺省。

M2 第一阶段只实现 `fade` 与 `dissolve`；其他转场退化为 `dissolve` 并警告。摄像机、色调与天气的画面不在本阶段。

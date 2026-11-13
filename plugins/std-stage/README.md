# std-stage

M1 的舞台逻辑插件，id 为 `stage`。只更新状态与产生动效，不渲染画面，也不读取玩家设置。

指令：

```hoshi
@scene classroom with fade(1s)
@show hina.smile at left layer=main with slide_in(0.3s)
@hide hina with dissolve(0.3s)
@move hina to right 0.8s
@camera zoom 1.3 on hina 0.6s
@camera reset
@shake screen strong
@flash white 0.2s
@tint sepia 0.3s
@tint clear
@weather rain fade_in=1s
@weather clear
```

`scene/show/hide/move/camera` 默认等待自身动效；`shake/flash/tint/weather` 默认不等待。通用 `wait`、`nowait`、`@wait` 由 VM 处理。位置可选 `left/center/right`，show 默认 `center`；层可选 `bg/main/fg`，默认 `main`。重复 show 原地更新位置和层，不改变数组次序。move 对未登场角色报告诊断并忽略，不产生移动动效。camera 的倍率默认 1、目标默认 null，reset 恢复两者；时长也可命名为 `duration=`。tint 使用滤镜名称字符串，`clear` 清除。

切片 `stage` 的初值：

```json
{
  "background": null,
  "shown": [],
  "appearance": {},
  "camera": { "zoom": 1, "target": null },
  "tint": null,
  "weather": null
}
```

`shown` 的元素为 `{character, position, layer}`，数组顺序即层叠顺序；`appearance` 为 `{角色id:{属性组:属性}}`。同组替换、不同组保留；未知属性报告英文诊断并忽略。hide 只移除立绘，scene 设置背景并清空 shown，均保留外观。天气保存 `rain/snow`，clear 对应 null。转场动效包含 `op/target/transition`，时长取转场的第一个参数（毫秒），省略时为 0。

提供无状态方法对象 `stage`：`setAppearance(ctx, character, attrs)` 按 `ctx.characters` 的分组合并外观；`motion(ctx, character, name, args)` 产生时长为 0 的动作动效。服务通过调用方传入的上下文读写 stage 切片。

注册的动作 schema：jump、bounce、wave、shake、shiver、nod、tilt、point、sigh、twitch。转场 schema：fade、dissolve、slide_in、wipe、pixelate。M1 不执行渲染和动画采样。

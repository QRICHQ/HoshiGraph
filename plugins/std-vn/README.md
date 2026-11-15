# std-vn

M1 的文字叙事逻辑插件，id 为 `vn`。注册 `say`、`choice`、`input`、`nvl`、`title`；台词行和说话人块由编译器降为 `say`。不注册状态切片、不提供服务。

- `say` 等待 `{kind:'action', name:'advance'}`。`ctx.settings.textSpeed` 为每码点毫秒数，仅接受有限正数，其余值均按 0 处理、文字立即显示；有效正数时未显示完的第一次点击补全，下一次推进。`{w}` 分段，`{w=0.5}` 仅在文字速度为有效正数时增加 500 毫秒停顿；即时显示时忽略该停顿，一次推进即可结束当前段，`{speed=2}` 使后续文字加倍速；ruby 只计正文，`{br}` 换行。停靠只保存 `{segment, since, complete}`，不创建计时器。prompt 显示截至当前段的纯文本、显示名和角色 id。
- `choice timeout=5s style=rebuttal` 使用列表项和 `@on timeout`。`[if]` 为假的项隐藏，`[once]` 用过的项消失；输入以列表项 id 标识：`{kind:'choice', item:id}`。超时有可用处理器时等待它完成，否则直接继续；无可选项且无超时则报告诊断并继续。
- `input player prompt="名字？" default="玩家"` 只写已声明的 `@state` 变量；输入为 `{kind:'text', value:'...'}`，空字符串采用默认文字。
- `nvl` 执行正文，不保存额外状态。`title "第一章" duration=2s` 产生标题动效，默认等待 2000 毫秒，可用 `nowait` 覆盖。

显示名依次取台词 `as` 覆盖、角色表 `name`、角色 id；引号说话人直接使用引号内文字，旁白为 `null`。通过可选服务 `stage` 调用 `setAppearance` 和 `motion`；未安装 stage 时忽略说话人属性与动作。文内动作和文内指令在 M1 不执行。

包清单以插件 id `stage` 声明可选依赖；开发依赖 `@hoshigraph/plugin-std-stage` 仅用于导入提供方导出的 `StageService` 类型。测试工具按传入顺序注册插件；联用时先传 `{definition: stage, provides:['stage']}`，再传 `{definition: vn, optionalDependsOn:['stage']}`。`runHeadless` 的角色表可以同时提供 `name`、`groups` 和编译用的 `motions`。

`say` 的 `prompt.ready` 使用同一份 `segments` / `schedule` 与当前文字速度，等于本段起始时刻加显示时长（向上取整到引擎刻）。已补全或零时长段取起始时刻；到 `ready` 时默认输入恰好可以推进。`choice`、`input` 没有默认推进输入，不提供 `ready`。

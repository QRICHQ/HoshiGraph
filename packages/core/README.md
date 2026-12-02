# @hoshigraph/core

运行时内核。当前提供配置类型、插件宿主、表达式求值与 VM（事务、逻辑时钟、事件、前台锁、存读档与内容变化解析、回滚前滚及已读追踪）、无头驱动、录制重放与存档往返检查。表达式与赋值的规范语义见 [语言规范 §7.2–§7.3](../../docs/02-script-language.md#72-修改)，随机数、效果和错误策略见 [D96–D100](../../docs/09-decisions.md)。

## 插件宿主 API

`createPluginHost(): PluginHost`；`host.register(definition, meta): Registration`；`host.runtime(): PluginRuntime`。
导出 `PluginDefinition`、`PluginApi`、`PluginMeta`、`PluginHost`、`PluginRuntime`、`Registration`、`DefinitionProblem`、`RegistryKind`、`ServiceIssue`、`SliceDefinition`，以及各注册定义与上下文类型。`collectSchemas` / `SchemaCollection` 已移除。

注册、服务、身份与运行时组装的规范见 [D129–D133](../../docs/09-decisions.md)、[插件 API §4–§5](../../docs/04-plugin-api.md)。`PluginRuntime` 可直接展开进 `VmOptions`；Node 项目的完整选项由 [project 的 runtimeOptions](../project/README.md#68-运行准备-runtimeoptions) 组装。

`MountContext.node`（也在 `CommandContext` 上）提供当前 `{ id, op }`；`CommandContext.diagnostic(message)` 提交后产生 `VmLogEntry` 的 `plugin-diagnostic` 日志，消息字段为 `message?: string`。非字符串消息复用 HS6023；所有权由 `VmOptions.slices[name].owner?: string` 与宿主注册边界检查。

`api.ui.slot(name, component)` 收集到 `runtime.slots[name] = { component, owner }`；名称为 `<layer>.<id>`，段内允许字母、数字、下划线和连字符，首字符为字母或下划线。同一插件或两个插件重复注册都返回 `duplicate`（`registry: 'slot'`）。core 将组件视为 `unknown`，无头环境不使用它；plugin-sdk 用 React 的 `ComponentType<Props>` 提供作者类型。`api.setting` 的枚举设置可带 `valueLabels`，键必须属于 `values`。

`vm.revision` 只在非时钟状态、持久状态或设置变化时增加，读档与历史恢复也产生修订；仅推进时钟不触发渲染投影。`_title` 入口的主执行流在段落末尾结束并保留最终状态，其他入口仍禁止自然贯穿。

## 表达式 API

从 `@hoshigraph/core` 导入；输入类型 `IRExpr`、`JsonValue` 来自 `@hoshigraph/script`。

| 导出 | 用途 |
|---|---|
| `evaluate(expr, env): JsonValue` | 求值表达式 |
| `evaluateCallStatement(expr, env): void` | 求值无赋值目标的调用语句；仅根调用额外允许 `write`，返回值仍检查为 JSON |
| `resolveTarget(expr, env): ResolvedTarget` | 取得 `{ scope, name, path }`；先计算下标，不读取状态，数字保留到容器读写时转换 |
| `assignPath(root, path, value): JsonValue` | 返回修改后的根，共享未改动的分支，不修改输入 |
| `binary(operator, left, right): JsonValue` | 对已经求值的操作数运算，供复合赋值复用；短路由 `evaluate` 控制 |
| `equal(a, b)`、`truthy(value)`、`toText(value)` | 结构相等、真值、统一文字转换；文字转换复用 script 的 `canonicalJson` |
| `isJsonValue(value): value is JsonValue` | 检查注册函数返回的数据 |
| `SeededRandom`、`mix64(bigint): bigint` | 共享随机游标与无状态混合函数 |
| `RuntimeError`、`DiagnosticCode`、`DiagnosticMessages` | 结构化错误及集中英文消息 |

导出类型：`Effect`、`EvalFunction`、`EvalEnv`、`ResolvedTarget`、`RandomState`、`RuntimeCode`、`RuntimeParameters`。

```ts
interface EvalFunction {
  effect: 'read' | 'random' | 'write'
  minArgs: number
  maxArgs?: number
  call(args: readonly JsonValue[]): unknown
}
interface EvalEnv {
  read(scope: 'state' | 'persistent' | 'data' | 'local', name: string): JsonValue
  fn(name: string): EvalFunction | undefined
  seed: number  // seed() 读取当前快照的根种子
  random?: SeededRandom
  allow: 'read' | 'random'
}
```

`isJsonValue` 与 `@hoshigraph/script` 导出的是同一个函数，实现位于 script 的 `src/ir/json.ts`。

宿主预先将注册函数绑定到自己的上下文，提供合法 JSON 状态与 IR。内置函数优先于同名注册函数。函数存在性、效果、随机游标和参数个数在执行参数之前检查；参数依次求值。宿主 `read`、函数回调抛出的异常原样交给调用方处理；求值器自己检测出的错误均为带 `code`、`params` 的 `RuntimeError`，不附源码位置。事务回滚、节点定位属于 VM。

JSON 检查不执行 getter 或 `toJSON`，拒绝访问器、符号键、不可枚举数据属性和数组附加字段；共享引用允许，循环不允许。容器辅助 API 的输入应满足 `JsonValue` 数据约束。

赋值调用顺序：`resolveTarget` → 读取一次根 →（复合赋值时读取旧目标）→ `evaluate` 右侧 →（复合赋值时 `binary`）→ `assignPath` → 宿主写回根。普通赋值不读取旧目标值。

```ts
const random = new SeededRandom({ seed: 1234567, counter: 0 })
random.next()
random.int(1, 6)
random.pick(['a', 'b'])
const saved = random.state // 独立的 { seed, counter, streams? } 快照
const restored = new SeededRandom(saved)
```

`seed`、`counter` 均以非负安全整数保存；达到计数上限后再抽取报 HS6015，避免静默丢失精度。固定单值区间也消耗一次抽取。内部整数采样使用 BigInt；拒绝采样的每次重试各推进一次计数。

## 目录

- `src/expr/values.ts`：JSON 检查、相等、真值、文字、容器访问。
- `src/expr/random.ts`：SplitMix64 和整数拒绝采样。
- `src/expr/builtins.ts`：内置函数实现。
- `src/expr/evaluate.ts`：求值、运算与调用能力检查。
- `src/expr/assign.ts`：目标解析与不可变路径写入。
- `src/diagnostics.ts`：运行时诊断。
- 相邻 `*.test.ts`：中文测试及固定种子的表达式树测试。

## 诊断

| 代码 | 含义 |
|---|---|
| HS6001 | 未知内部运算符、表达式或非调用语句 |
| HS6002 | 运算或内置函数的操作数类型错误 |
| HS6003 | 非有限数值结果 |
| HS6004 | 除以零或对零取余 |
| HS6005 | 在非数组、非对象上访问或写入成员 |
| HS6006 | 对象键不是字符串或有限数字 |
| HS6007 | 数组下标不是非负整数 |
| HS6008 | 未知函数 |
| HS6009 | 函数参数个数错误 |
| HS6010 | 调用效果超过当前位置允许范围 |
| HS6011 | 随机效果缺少随机游标 |
| HS6012 | 注册函数返回非 JSON 数据，附函数名 |
| HS6013 | 要求非空的集合为空 |
| HS6014 | 数值边界、抽样大小或权重非法 |
| HS6015 | 随机状态非法或计数耗尽 |
| HS6016 | 赋值目标不以 state/persistent 变量为根 |
| HS6017 | 数组写入不存在的元素 |
| HS6052 | 随机分流名称或键非法 |
| HS6053 | 指令参数的表达式结果不符合声明的类型 |

## VM API

从 `@hoshigraph/core` 导入 `Vm`、`VmOptions`、`SaveData`、`LoadResult`、`LoadReport`、`ContentId`、`GameId`、`ResolutionIssue`、`Departure`、`VmSnapshot`、`GameState`、`PersistentState`、`RuntimeDiagnostic`、`EffectRecord`、`VmLogEntry`。状态和执行位置类型包括 `Fiber`、`Frame`、`Activation`、`Wait`、`Slot`、`Timer`、`QueuedEvent`、`BlockEvent`；JSON 视图类型为 `JsonObject`、`ReadonlyValue`、`ReadonlyJson<T>`。

```ts
const vm = Vm.start({
  program, commands, entry: 'start', seed: 42, dev: true,
  // functions, data, slices: { stage: { initial: {} } },
  // persistent: { vars: {}, plays: {} }, read: [], rollback: 200,
  // game: { id: 'game', version: '1' }, content: { ir: 'hash', plugins: {} }, migrate,
  // stepLimit: 100_000, host: { effect(record) {}, log(entry) {} },
})
vm.input({ kind: 'action', name: 'advance' })
vm.advance(0) // 处理当前刻；advance(n) 跳过没有事件的空闲刻
const save = vm.save()
const result = Vm.load({ ...options, persistent: vm.persistent, read: vm.readIds() },
  JSON.parse(JSON.stringify(save)))
if (result.kind === 'resumed') result.vm.advance(0)
// changed 时展示 result.report；用户选择后才调用 result.restart?.()
vm.rollback()
vm.rollforward()
vm.history // { back, forward }
vm.isRead('line-id')
vm.readIds() // 首次标记顺序的独立数组
```

`stepLimit` 必须是正安全整数，缺省为 100_000；非法配置由 `start/load` 同步抛出 `RangeError`，不生成运行时 HS 诊断。

`start` 同步运行到等待、结束或错误；`input` 只入队，`advance` 才处理。`status` 为 `running | ended | halted`；`diagnostic` 带 `code/message/params/fiber/label/node/src`，文件及行号转换留给调用方。`state` 与 `persistent` 为只读类型视图；`snapshot()` 返回结构共享的已提交 `{ state, persistent }`，调用方不得修改它。已结束或出错时，普通 `input/advance` 不做操作；`kind: 'setting'` 输入仍立即生效。

`save()` 返回共享已提交 `state` 的 `SaveData`，不包含持久状态、已读、设置与历史；宿主负责序列化与保存这些独立数据。`load(options, save)` 返回 `resumed` 或带可选 `restart()` 的 `changed`；格式、游戏身份及迁移失败同步抛出 `RuntimeError`。`GameConfig.migrate` 与 `VmOptions.migrate` 使用相同签名。`rollback` 容量为非负安全整数（默认 200、0 关闭），非法配置抛出 `RangeError`。`snapshot()` 只保留给内部及结构共享测试使用。

存读档、协调报告、回滚前滚及已读的规范见 [运行时 §7–§9](../../docs/03-runtime.md#7-存档)、[C1/C5/C6](../../docs/12-core-contracts.md)、[D121–D128](../../docs/09-decisions.md)。

插件生命周期类型仍由 `src/plugin/types.ts` 导出：`CommandDefinition = CommandSchema & CommandLifecycle`，以及 `CommandContext`、`MountContext`、`ReadContext`、`FunctionContext`、`Update`、`Outcome`、`Signal`、`CancelReason`、`CommandItem`、`CommandHandler`。`Outcome` 只能由当前回调的 ctx 创建；省略 `run/wake` 或返回 `undefined` 表示完成。`createPluginHost` 同一次注册产生 schema 与包装后的运行时回调。

`ctx.update('vars', recipe)` 修改变量对象；切片名修改对应切片；`'block'` 修改当前节点的块状态（初始为 `null`，可由 recipe 返回初值）。recipe 可修改草稿或返回替换值。`ctx.isRead(id)` 查询已提交与当前步骤的已读标记。`vars/persistent/settings/slice()/block/args/items/handlers` 提供只读值；开发模式原地冻结读取视图并跳过已经冻结的子树；`options.data` 在构造时冻结一次，读取不复制数据。`FunctionDefinition.call(ctx, ...args)` 接收已求值 JSON 参数，函数 ctx 根据声明的效果限制写入和随机能力。

新增的插件接口与状态类型：

- `CommandSchema.foreground?: boolean`、`yieldable?: boolean`，由插件宿主投影；不再使用 `Fiber.holdsForeground` 或 `park` 的 `foreground` 选项。
- `ctx.detach(data, { wakeAfter? })` 返回后台停靠结果；`ctx.park(data, { wakeAfter? })` 的计时属于本次停靠。
- `CommandContext` 与 `MountContext` 提供 `emit(name, ...args)` 和只读 `handlers: { id, event, args, available }[]`。只有 mount 上的 `emit` 可在回调结束后使用，UI 调用进入 `vm.input({ kind: 'event', target, name, args })`；其他成员仍只在回调内有效。
- `Signal` 新增 `{ kind: 'handled', event, args, handler }`；`CancelReason` 新增 `'event' | 'interrupt'`。
- `GameState.foreground: string[]`；`Fiber.kind` 支持 `main | handler | background`，处理器执行流带 `handler: { target, id, event }`；`QueuedEvent` 区分 `input` 与 `event`。内联事件由目标的 `Wait.child.event?: BlockEvent` 保存。

事件匹配、锁、交接、中断、取消与恢复的规范见 [C2](../../docs/12-core-contracts.md#c2-事件调度与前台锁)、[D112–D120](../../docs/09-decisions.md)、[插件 API §4.3](../../docs/04-plugin-api.md#43-执行上下文-ctx)。`@when`、实例级定时事件、玩法执行流不在此版本范围内。

回调内调用 `save/rollback/rollforward/prompt/emit` 或重入 `input/advance` 同步抛出 HS6034，调用本身不改变状态；若插件未捕获，按正常回调错误处理。UI emit 的过期、未声明或参数错误：开发模式抛给调用者，正式模式忽略并记 `stale-context`，不停止 VM。`mount/unmount` 执行中 emit 报 HS6025。

每个 VM 使用独立的 `new Immer({ autoFreeze: dev })`。事务同时覆盖游戏状态、持久状态、随机游标和执行位置；宿主动效在提交后发送，失败事务不会泄漏动效。`host.effect` 收到 `{ spec, duration, at, fiber, instance }`，`at` 是发起刻；`host.log` 收到丢弃输入、丢弃计时、过期上下文，以及 `dropped-event`（目标已死亡）、`unhandled-event`（无匹配处理器）记录。宿主 sink 抛出的异常被隔离，不参与逻辑。UI 回调失败按 D110 保留提交，诊断 `params.callback` 标明 `mount/unmount`，剩余 UI 回调被跳过。

**Immer 11.1.21 的已知限制（D111）：** 插件 recipe 给 `__proto__` 键直接赋值可能触发 Immer 的 `Object.setPrototypeOf() cannot be used on an Immer draft`；VM 将其包装为 HS6021、回滚该步并停止，不会静默改变原型。已有 own `__proto__` 下的嵌套修改、删除以及 `constructor` 普通数据键可用。VM 内部名字写入复用 `assignPath` 或 computed own-property 构造，脚本变量及 `endings["__proto__"]` 可经过 JSON 存读档继续更新；不在入口统一转换对象原型。

## 插件与 VM 模块

| 模块 | 职责 |
|---|---|
| `src/plugin/types.ts` | 插件定义、宿主、服务问题及上下文类型 |
| `src/plugin/host.ts` | 唯一注册入口、服务与运行时组装 |
| `src/plugin/schema.ts` | 编译 schema 投影与安全自有属性写入 |
| `src/plugin/acting.ts` | 同步注册边界的身份栈 |
| `src/vm/state.ts` | 状态、选项、诊断与快照类型；初值及开发冻结 |
| `src/vm/transaction.ts` | 同时管理游戏与持久状态的 Immer 工作副本 |
| `src/vm/values.ts` | 参数、文本 runs、items、handlers；复用 script 的 `textArguments` |
| `src/vm/path.ts` | 标签、容器与激活链导航 |
| `src/vm/core-ops.ts` | 单步执行、核心指令、取消与子容器完成 |
| `src/vm/commands.ts` | ctx 能力、有效期、outcome 所有权、安全名字写入 |
| `src/vm/queue.ts` | 到期候选的 `(tick, class, seq)` 顺序及下一个有事件的刻 |
| `src/vm/events.ts` | 目标解析、可投递性、处理器匹配及内联/后台投递 |
| `src/vm/lock.ts` | 主执行流与持锁者、忙碌判断、交接点和中断 |
| `src/vm/fibers.ts` | 活实例定位、惰性活动链与执行流移除 |
| `src/vm/save.ts` | 存档信封、报告类型与 JSON/形状校验 |
| `src/vm/resolve.ts` | C5.2 位置解析、重启与执行流清理 |
| `src/vm/reconcile.ts` | 变量、持久状态与切片的纯函数协调 |
| `src/vm/history.ts` | VM 本地交互点、离开原因与回滚前滚时间线 |
| `src/vm/vm.ts` | 启动、恢复、推进、提交后 UI 与错误停止 |
| 相邻 `*.test.ts`、`test-support.ts` | 核心操作、契约、夹具及附着到 sample schemas 的测试插件 |

## VM 诊断

| 代码 | 含义 |
|---|---|
| HS6018 | 未知或非字符串标签目标 |
| HS6019 | 执行到未知操作 |
| HS6020 | 非法内部 IR/执行位置，包括参数 wildcard |
| HS6021 | 非 RuntimeError 回调异常，保留回调名与原消息 |
| HS6022 | 非当前回调构造的 outcome 或其他非 thenable 的非法返回值 |
| HS6023 | 非 JSON 停靠数据、结果、更新值或输入，或非字符串的 ctx.diagnostic 消息 |
| HS6024 | 开发模式使用过期 ctx |
| HS6025 | 只读上下文请求修改、随机或 outcome 能力 |
| HS6026 | 当前逻辑刻超出步数限制 |
| HS6027 | 时长或逻辑刻不是非负安全整数 |
| HS6028 | 标签参数数量不匹配，包括跳向带参数标签 |
| HS6029 | for 的集合不是数组 |
| HS6030 | 最底层调用帧贯穿返回 |
| HS6031 | enterBody/enterItem 指向不存在的容器 |
| HS6032 | ctx.update 目标切片不存在 |
| HS6033 | 任意回调返回 Promise/thenable（含 run/wake、cancel、mount/unmount 和注册函数） |
| HS6034 | 回调内调用 save/rollback/rollforward 或重入 input/advance |
| HS6035 | 发出者活动链上没有实例声明该事件 |
| HS6036 | 事件实参数量与 schema 声明不符 |
| HS6037 | 非 run 返回 detach，或后台实例返回 enterBody/enterItem/detach |
| HS6038 | break/continue 跨越处理器执行流的惰性目标 |
| HS6039 | 非法存档格式或形状，带 `path`；非法迁移结果路径以 `migrate` 开头 |
| HS6040 | 存档属于其他游戏，带 `expected` 与 `actual` |
| HS6041 | 当前执行身份不能修改其他插件的切片，带 `target`、`owner`、`actor` |
| HS6042 | 调用了不可用服务的占位方法，带 `service` |
| HS6043 | 非法录制结构，带 JSON 指针 `path` |
| HS6044 | 非法回答列表，带 JSON 指针 `path` |
| HS6045 | 非法 prompt 描述，带 `op` 和 JSON 指针 `path` |

`migrate` 抛出异常使用 HS6021，`callback: 'migrate'`。回滚卸载失败使用 `VmLogEntry.kind: 'unmount-failed'`，继续恢复。

## 无头运行与录制

规范见 [D134–D140](../../docs/09-decisions.md)、[C3](../../docs/12-core-contracts.md#c3-逻辑时间与确定性)；插件作者的包装 API 见 [plugin-sdk/testing](../plugin-sdk/README.md)。本模块无 Node 依赖。

VM 新增公开成员：

| API | 返回 / 用途 |
|---|---|
| `vm.prompt(): PromptSite \| null` | 查询前台交互点；生命周期 `prompt(ctx, data)` 使用 mount 风格的只读上下文 |
| `vm.waiting(): Waiting \| null` | 查询持锁执行流最内层已提交活动记录；非 running 时为 null |
| `vm.nextTick(): number \| null` | 查询未来最早计时器或队列刻，不创建草稿 |
| `vm.emit(instance, name, ...args): Input \| undefined` | 复用 UI 事件路径，返回实际排入的输入；正式版忽略时返回 undefined |
| `vm.settings`、`ctx.settings` | 只读逻辑设置；`VmOptions.settings` 提供初值，非法初值抛 RangeError |
| `VmOptions.host.operation(op)` | 生效操作之后的观察回调，异常隔离 |

导出 `Input`、`Prompt`、`PromptSite`、`Waiting`、`VmOperation`。`Waiting = { fiber, label, node: { id, op, src: SrcRef } \| null, wait: string \| null }`。`ContentId.data?: string` 接受宿主给出的数据表哈希。设置及操作的规范见 D135、D137；设置输入在 ended/halted 状态下仍可用。

| API | 用途 |
|---|---|
| `Recorder.start(options)`、`Recorder.load(options, save)` | 从创建开始捕获操作；后者返回 resumed/changed，restart 返回 Recorder |
| `recorder.vm`、`recorder.recording()` | 操作 VM；读取独立的 JSON 录制对象 |
| `validateRecording(value)` | HS6043 结构校验 |
| `replay(recording, content, { host? }?)` | 逐条验证；仅 load 未产生 VM 的发散结果中 `vm` 为 null |
| `stateHash(capture: StateCapture)` | 对共享已提交视图和本条动效计算按对象身份缓存的结构哈希 |
| `drive(vm, driver, limits?)` | 自动处理逻辑时间与回答，返回结果和 transcript |
| `scripted(answers)`、`sequence(answers)` | 决策点回答列表 / 每次询问回答列表 |
| `isDecision(site)` | 判断无 prompt、无 default 或含 options 的决策点 |
| `parseAnswers(value)` | HS6044 校验并返回独立回答列表 |
| `applyAnswer(vm, site, answer, maxTick?)` | 通过 VM 公开 API 应用单次 Answer，记录实际 input |
| `roundTrip(options, answers, { at? }?)` | 对指定或全部询问点检查 JSON 存读档往返 |

同时导出 `Recording`、`RecordingEntry`、`RecorderLoadResult`、`ReplayContent`、`ReplayResult`、`StateCapture`、`Answer`、`Driver`、`DriveLimits`、`DriveResult`、`TranscriptEntry`、`AnswerResult`、`RoundTripReport`。

`drive` 的 prompt 异常保留 RuntimeError 的 `code`、`params`、`message`；用 `vm.waiting()` 补 `fiber/label/node` 和节点的真实 `src`。普通 halted 结果使用 VM 自己的完整诊断。等待跨越时钟预算时只推进到上限之后一刻，再按循环顺序报告结果。`roundTrip` 对每次检查使用同一组计数包装器覆盖保存前和读档后；VM 在停靠点读档只 mount，不调用 run。

`Answer` 的四种形状为 `{ option }`、`{ input }`、`{ emit: { name, args } }`、`{ wait }`。emit 使用当前停靠实例调用 `vm.emit`，transcript 的 `input` 取其返回值，不再次排入输入。`applyAnswer` 将 emit 返回 undefined 或抛出的所有 `RuntimeError` 转为 `stopped / invalid-answer`（包括 HS6024 过期实例、HS6035 未声明事件、HS6036 参数个数，以及 HS6023 JSON 和 HS6034 重入错误）；其他异常继续抛出。回答列表中的非法 name/args 使用 HS6044 的 `/N/emit/name`、`/N/emit/args` 指针。

结构哈希使用 script 导出的唯一 `fnv1a64`：标量哈希规范 JSON；数组哈希 `[` + 逗号分隔的子哈希 + `]`；对象按键排序，哈希 `{` + 逗号分隔的 `JSON.stringify(key):子哈希` + `}`。模块级 WeakMap 缓存数组和对象身份，依赖 C6 的已提交状态不可变；每条捕获的根对象和 effects 数组都是新对象，结构共享子树可复用哈希。

```ts
const recorder = Recorder.start(options)
const result = drive(recorder.vm, scripted([{ option: 0 }, { wait: 'next' }]))
const file = JSON.parse(JSON.stringify(recorder.recording()))
const verified = replay(file, content)
```

| 模块 | 职责 |
|---|---|
| `src/vm/prompt.ts` | prompt 描述校验 |
| `src/headless/types.ts` | 录制、驱动及检查报告类型 |
| `src/validate.ts` | VM 与无头工具共用的结构校验、JSON 指针；JSON 遍历复用 script 的 jsonErrorPath |
| `src/headless/validation.ts` | 无头工具的 JSON 复制与类型转换 |
| `src/headless/hash.ts` | 共享快照/动效捕获、带身份缓存的结构哈希 |
| `src/headless/recording.ts` | 录制结构校验 |
| `src/headless/recorder.ts` | 宿主回调组合、延迟哈希与推进合并 |
| `src/headless/replay.ts` | 从录制创建 VM、逐条发散验证 |
| `src/headless/answers.ts` | 回答列表校验与两种驱动 |
| `src/headless/drive.ts` | 单次回答应用与驱动循环 |
| `src/headless/round-trip.ts` | 询问点存档往返与 run 计数比较 |

## 开发恢复与预设（D165 / D166）

`reloadVm(oldProgram, newOptions, save, sourceLines?)` 复用 `Vm.load`，返回 `{ vm, report }`；`report` 包含 `how`（`exact` / `successor` / `label-restart` / `full-restart`）、英文原因、主执行流位置 `at`（有行号表时含 `line` / `col`）和首次读档的完整 `load` 报告。仅最内层节点在新 IR 中完全消失、所在容器精确匹配时，按旧 IR 同级顺序寻找后继；新插入的节点不参与查找，移动节点不会被当作删除。后继尚未执行；无后继则完成该子容器。挂载失败完全重启并报告原诊断。

`VmOptions.keepDeletedVars` 保留已删除的 `@state`（普通读档默认丢弃）；`deferExecution` 让读档只恢复挂载，把可运行语句留到下一次 `advance`。两项均为可选录制选项，重放保留相同语义；旧录制不受影响。`sourceLines` 不属于 `VmOptions`，独立提供各文件的 UTF-16 行起点，供开发报告定位。

纯函数 `patchState`、`jumpState`、`applyPreset` 不修改输入：补丁按变量名或切片名替换值；预设从执行入口前的全新状态叠加，`persistent` 表示持久变量映射。未知 `@state` / `@persistent` 名称统一列出并拒绝。跳转仅接受无参数标签，保留变量、切片和玩法状态，重建主执行流并清空旧执行流、锁、计时器与队列。`executionWhere` 返回 `ExecutionWhere`，输出执行流、调用帧、活动链（含 IR 指令名 `op`）、前台锁及源码位置。`sourceLocation(program, src, sourceLines?)` 返回 `SourceLocation { file, line, col, offset }`，行列从 1 开始，列与偏移按 UTF-16 计数；无行号表时按单行处理。

### 历史记录与播放驱动接口（D181–D182）

`Prompt.ready?: number` 是非负整数引擎时刻，从此刻起默认输入会推进而不是补全；非法值报 HS6045。导出 `Departure`、`BacklogEntry`，`vm.backlog()` 返回 `{ prompt: Prompt | null, exit: Departure | null }[]`，与回滚共用容量，只列到当前游标；当前停靠取实时描述，离开时保存最后的描述（含完整分段文字），捕获异常或非法描述时存 `null`，不停止 VM。`exit` 保留 D128 用于前滚比较的首次离开原因。读档不恢复旧历史，停靠时以载入的交互点作为唯一条目，描述取实时值且 `exit` 为 `null`；容量为 0 时关闭。

`rollback(steps = 1)` 一次挂载目标状态，不挂载中间状态；步数不是正安全整数或历史不足时返回 `false` 且无副作用。录制只在 `steps > 1` 时写步数，旧录制缺省为 1。

# @hoshigraph/runtime

浏览器外壳：将插件运行时、VM、Stage 与 UiRoot 组装为游戏。由调用方加载 `@hoshigraph/ui-kit/default.css`，并给容器设置非零宽高。

两部分（D169）：`session.ts` 管 VM 的生命周期（插件注册、渲染宿主、开始 / 读档 / 重启、回滚、逻辑时钟、全局数据的保存），不碰 DOM；`game.ts` 是外壳（DOM、舞台、React 根、音频、输入、系统画面），每帧向 session 要一帧来渲染。热更新、调试加在 session 一侧，标题 VM 也由 session 管理，画面流程加在外壳一侧。

```ts
const game = await startGame({ element, game: bundle, dev: true })
game.vm()
game.setPreference('textSpeed', 30)
game.destroy()
```

`GameBundle` 包含编译后的程序、入口、VM 角色表、渲染用角色定义、数据与内容标识、游戏身份、依赖顺序排列的插件定义与元数据，以及逻辑素材名到 URL 的清单、`screens`、`gallery` 与按源码顺序去重的 `endings`。开屏默认关闭，标题默认 `{}`，鉴赏列表默认空；`screens.title: false` 表示直接进入游戏。可选 `migrate` 保留项目已有的存档迁移函数；它和插件定义都由浏览器模块导入，不作为 JSON 序列化。

- `startTitle(): TitleSession | null` 在没有 `_title` 时返回 `null`；否则启动独立 VM（回滚容量 0、独立种子、当前持久状态的结构化副本、空已读、不录制）。接口仅有 `frame(dt)` 与 `dispose()`，第一帧恢复、之后推进，结束后保持最终画面。标题产生的数据不写回全局；开发模式下遇到前台停靠只警告一次。session 销毁也会销毁仍存活的标题 VM。
- `unlock(kind, id)` 对 `cg`、`endings`、`music` 去重并调度保存，`unlocks()` 返回只读快照；session 不自行推导解锁。旧全局记录缺少 `unlocks` 时按空列表读取。插件替换组件可从 `session.runtime.slots` 取得。
- `StoredSave.summary` 同时保留显示用 `time` 与 epoch 毫秒 `createdAt`；写入方提供 `createdAt`，供外壳查找最新存档。
- 首次启动将注册设置的默认值补入全局偏好；仅 `logic: true` 的设置进入 VM。`setPreference` 检查类型、范围与枚举值，逻辑设置按 D137 立即生效并记录。
- 时钟使用 rAF，真实单帧最多 100 ms，随后应用快进的 10 倍倍率（最多 1000 逻辑刻），保留不足 1 ms 的余数；系统画面暂停 VM。初始启动、读档、回滚、前滚及重新开始后的第一帧直接恢复画面，该帧不推进逻辑时间。普通输入仍等下一次 `advance` 处理。
- 纯时钟推进不会增加 VM 修订或重新计算舞台、音频和 UI props 投影；投影不能读 `now`。React 只在帧修订或外壳状态变化时提交根组件，时钟订阅仍逐帧更新。同步提交确保组件读取的 `UiHost.mode()` 对应当前帧。恢复时重新挂载 UI 根组件，避免同实例、同时间位置的读档沿用旧的逐字动作记录。
- 点击、空格和回车采用 prompt 的默认输入；等待时忽略推进。滚轮/PageUp/PageDown 控制历史。交互控件、`data-hg-block`、编辑区域、组合键及按键重复不会触发游戏推进。键盘事件限定在可聚焦的游戏根节点内。
- 游戏中常驻快捷菜单，存读档使用 12 个槽位（索引 0–11），不生成缩略图。读档改变结构时，开发模式记录报告并在可重启时重启；玩家模式显示错误和重新开始按钮。
- 默认 IndexedDB 数据库按 `game.id` 隔离，无 id 时使用 `content.ir`。存档与全局持久状态、已读、偏好分开存储。全局写入合并为约 200 ms 一次，并在 `pagehide` 和 `destroy` 时发起最终写入。浏览器退出时不能保证异步事务一定完成。
- 注入的 `GameStorage` 由调用方管理；默认创建的存储由外壳关闭。另提供内存实现用于测试。
- Howler 封装在 `AudioBackend` 后；相同素材在恢复时继续播放，恢复帧清除一次性音频及淡出中的旧声道。四个标准音量分别读取对应的 `*Volume` 偏好。

本后端切片提供标题 VM、配置与注册表，系统画面的交互由外壳实现；session 提供自动、快进与历史记录数据，交互与调试浮层由外壳实现。运行错误提供既有 VM 诊断码、消息、源文件、行、UTF-16 列与偏移；本包不新增诊断码。真实浏览器中的 Pixi 绘制、音频解锁与视觉表现仍由设计师验收。

## 热更新与调试（D165 / D166 / D180）

`handle.reload(bundle)` 委托 session：重新注册插件、建立渲染宿主，按 core 的恢复规则换成新 VM；下一帧为 `restore`，历史清空，开发录制从实际恢复存档重新开始（`session.recording()` 读取当前录制）。标题画面尚无游戏 VM 时仅替换内容，报告 `how: 'exact'`、`at: null`、`load: null`；标题 VM 的重启仍由外壳负责。`handle.diagnostics(list)` 保存诊断、发通知并设置现有错误面板文字，空列表清除。

运行器的 `ReloadReport.assets` 是排序后的逻辑素材名数组，包含新增、移除、URL 变化及内容哈希变化；`GameBundle.assetHashes` 区分同名同 URL 文件的内容编辑。舞台可据此失效贴图；此处不操作舞台缓存。`GameBundle.sourceLines` 提供各文件的 UTF-16 行起点，不属于 `VmOptions`，作为独立参数传给 `reloadVm`。有行号表时恢复位置 `at` 包含 `line` 与 `col`。

`handle.debug()` 返回开发态 `DebugSession`，页面浮层可直接 `await debug.handle(method, params)`，或使用按方法推导参数与结果的 `debug.call(method, params)`；本包导出 `DebugMethods`、`DebugNotifications` 与可按 `method` 收窄的 `DebugNotification`。`subscribe` 接收 `diagnostic`、`reloaded`，`connect` 注入服务器预设存储。支持 `state.get`、`state.set { vars?, slices?, persistent? }`、`exec.where`、`exec.jump { label, preset? }`、`program.outline`、`presets.list`、`presets.apply { name }`、`presets.save { name, from? }`。`preset` 是服务器预设名；保存只导出仍声明的变量。修改状态走存档补丁与读档，不增加 VM 写接口。无游戏 VM 时 `state.get` / `exec.where` 返回 JSON-RPC `-32000`；应用预设可建立新 VM。方法不存在为 `-32601`，参数非法为 `-32602`。

`program.outline` 接受空参数对象，返回 `ProgramOutline`：`labels: { name, file, line, params }[]` 按文件、行号排序，`params` 为参数个数；`vars` / `persistent` 为程序声明的默认值，`slices` 为已注册切片名。标题画面也可调用，热更新后重新获取。`exec.where` 返回 core 导出的 `ExecutionWhere`，含前台锁栈、执行流、调用帧及活动记录；每层活动记录含 IR 的完整指令名 `op`，标签和活动记录均有 `source: { file, line, col, offset }`。行列从 1 开始，列与偏移均按 UTF-16 计数；缺少行号表时按单行换算。

session 分别保存编译与运行时诊断：`diagnostics(list)` 替换编译列表，仍返回临时错误面板文字；`report(issue)` 追加外壳报告的错误（文件、行、列可省略）；每帧同步当前 VM 诊断。任一列表更新时发送 `diagnostic { compile, runtime }`，`issues()` 返回同结构的独立快照，供浮层挂载时读取。开始、重启、读档、热更新和调试恢复替换游戏 VM 时清空运行时列表并通知，编译列表保留。`session.source({ f, s })` 使用当前程序和行号表换算源码位置。这些方法由调用方接入外壳。

协议、录制适配代码仅在 `import.meta.env.DEV && dev` 下动态导入。包构建保留可供开发使用的独立 chunk；最终 Vite 生产浏览器构建会消除该导入及 chunk，已有产物检查测试。未实现断点、单步或事件日志；本包不新增 HS 诊断码。

`handle.dev()`（仅开发模式）返回 `DevShell`，供调试浮层使用（D176–D179）：`viewport()` 是外壳正在使用的视口；`changes()` 在帧修订或外壳画面变化时递增，浮层据此决定是否重新请求；`externalErrors()` 把错误显示交给浮层，此后外壳面板不再显示，结局始终由 `system.ending` 插槽显示（D197），编译错误不再暂停游戏，挂上浮层之前收到的编译错误也随之解除暂停，外壳捕获的异常与存储错误经 `session.report` 进入 `runtime` 列表；`dismissError()`、`newGame()`、`title()` 是错误浮层的出口。

## 历史记录与播放模式（D181–D183）

`session.settings` 是插件与内置设置合并后的只读注册表，`session.runtime.settings` 仍仅含插件设置。内置 `autoDelay`（默认 1500 ms，500～5000，步长 100）和 `skipUnread`（默认关）归入“播放”组，不进入 VM 或录制；插件同名注册会在创建或热更新时抛错。偏好沿用默认值补全、校验和全局持久化流程。

`session.backlog()` 返回当前 VM 的 `{ prompt, exit }[]`，没有 VM 时为空；读档不恢复旧历史，停靠时只保留载入的交互点；`session.rollback(steps = 1)` 一次恢复目标条目。回滚和前滚都会关闭播放模式，恢复后的第一帧仍不推进时钟。

`session.playMode()` / `setPlayMode(mode)` 读取、设置 `'skip' | 'auto' | null`，驱动在 `frame(dt, paused)` 内完成：

- 快进每帧至多发送一次默认输入，默认只快进已读节点，遇到未读或无默认输入的停靠关闭；无 prompt 的等待继续加速。快进画面为 `restore`，逻辑时间仍推进。
- 自动在 `ready + autoDelay` 精确发送默认输入，再推进帧内剩余时间，每帧至多一次；缺少 `ready` 时使用首次观察该实例与该段 prompt 的时刻，prompt 结构变化重置计时。无默认输入时等待玩家，之后继续。
- 系统画面暂停时间与自动输入，保留模式；除首次恢复外，暂停中的快进帧为 `live`，避免反复重挂载 UI；结束或出错时两种模式均关闭。玩家手动推进只关闭快进，自动保持开启。所有推进和输入仍走 VM API，录制无需新增操作。

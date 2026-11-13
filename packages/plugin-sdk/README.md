# @hoshigraph/plugin-sdk

插件作者的类型、定义辅助函数和无头测试工具。规范见 [D139](../../docs/09-decisions.md)、[插件 API §14](../../docs/04-plugin-api.md#14-测试工具)。

## 定义 API

从 `@hoshigraph/plugin-sdk` 导入 `definePlugin`、`defineCommand`、`defineGame`。辅助函数保留对象身份和类型推导；定义与生命周期类型从 core 重导出，包含 `Prompt`、`Input`。

## 无头测试 API

从 `@hoshigraph/plugin-sdk/testing` 导入：

| API | 用途 |
|---|---|
| `runHeadless(setup): TestGame` | 同步注册插件并编译内联剧本，创建录制中的 VM |
| `checkReplay(game): ReplayResult` | 重新注册、编译并在新实例中重放 |
| `checkSaveRoundTrip(setup, answers, { at? }?): RoundTripReport` | 包装 core 的 roundTrip |

`HeadlessSetup`：`script`（字符串或 `{ path, text }[]`）、`plugins: TestPlugin[]`，以及可选 `characters/data/entry/seed/settings/persistent/read/rollback/dev`。`TestPlugin` 可以是定义或 `{ definition, version?, dependsOn?, optionalDependsOn?, provides? }`。开发模式默认开启。

`TestGame`：

- 只读 `vm/state/persistent/status/ending/transcript`；
- `prompt()`、`last(kind)`、`advanceUntil(kind | op | predicate?)`；
- `choose(index)`、`answer(answer)`、`input(input)`、`emit(name, ...args)`、`wait(ticks | 'next')`、`drive(answers, limits?)`；
- `recording()`、`replay()`。

同时导出 `Answer`、`DriveLimits`、`DriveResult`、`PromptSite`、`Recording`、`ReplayResult`、`RoundTripReport`、`TranscriptEntry`。每个回答都通过 core 的驱动或单次回答应用，试玩记录可直接用于往返检查。`emit(name, ...args)` 等价于 `answer({ emit: { name, args } })`；回答列表也接受此形状，transcript 同时保留该回答和实际事件输入。`advanceUntil()` 使用 core 的 `isDecision(site)` 判断决策点。

## 目录

| 模块 | 职责 |
|---|---|
| `src/index.ts` | 定义辅助函数和作者类型 |
| `src/testing/setup.ts` | 顺序注册、诊断收集、内联编译与运行选项 |
| `src/testing/index.ts` | TestGame 与重放/往返检查包装 |
| 相邻 `*.test.ts` | 中文 API 与错误处理测试 |

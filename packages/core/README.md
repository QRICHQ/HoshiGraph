# @hoshigraph/core

运行时内核。当前提供配置类型、插件 schema 收集与表达式求值模块；VM、事务及插件上下文由后续模块接入。表达式与赋值的规范语义见 [语言规范 §7.2–§7.3](../../docs/02-script-language.md#72-修改)，随机数、效果和错误策略见 [D96–D100](../../docs/09-decisions.md)。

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
  random?: SeededRandom
  allow: 'read' | 'random'
}
```

宿主预先将注册函数绑定到自己的上下文，提供合法 JSON 状态与 IR。内置函数优先于同名注册函数。函数存在性、效果、随机游标和参数个数在执行参数之前检查；参数依次求值。宿主 `read`、函数回调抛出的异常原样交给调用方处理；求值器自己检测出的错误均为带 `code`、`params` 的 `RuntimeError`，不附源码位置。事务回滚、节点定位属于 VM。

JSON 检查不执行 getter 或 `toJSON`，拒绝访问器、符号键、不可枚举数据属性和数组附加字段；共享引用允许，循环不允许。容器辅助 API 的输入应满足 `JsonValue` 数据约束。

赋值调用顺序：`resolveTarget` → 读取一次根 →（复合赋值时读取旧目标）→ `evaluate` 右侧 →（复合赋值时 `binary`）→ `assignPath` → 宿主写回根。普通赋值不读取旧目标值。

```ts
const random = new SeededRandom({ seed: 1234567, counter: 0 })
random.next()
random.int(1, 6)
random.pick(['a', 'b'])
const saved = random.state // 独立的 { seed, counter } 快照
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
| HS6014 | clamp 或 randint 的边界非法 |
| HS6015 | 随机状态非法或计数耗尽 |
| HS6016 | 赋值目标不以 state/persistent 变量为根 |
| HS6017 | 数组写入不存在的元素 |

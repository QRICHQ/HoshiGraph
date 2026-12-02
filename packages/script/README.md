# @hoshigraph/script

`.hoshi` 剧本语言的解析、降解、绑定与 IR 生成。语言规范见 [docs/02](../../docs/02-script-language.md)，语法与绑定边界见契约 [C4](../../docs/12-core-contracts.md)。

本文是 **CST 的结构规范**（§1–§9），也是格式化器（§10）与控制流检查、lint（§11）的规范：降解阶段、格式化器、LSP 和 M4 编辑器都只依赖这里写明的形状。解析器的实现、快照（`src/__snapshots__/*.cst.txt`）与本文不一致时，以本文为准并修正实现；需要改变形状时，先改本文。

```ts
import { parse, print, debugDump } from '@hoshigraph/script'

const { root, diagnostics } = parse(text)   // 不接收插件、schema 或角色表
print(root) === text                         // 恒成立
```

---

## 1. 不变量

| # | 规则 |
|---|---|
| I1 | **无损**：`print(root) === text`，包括 BOM、CRLF / CR、Tab、全角空格、错误输入。叶子 token 按源码顺序拼接即为原文。 |
| I2 | **与插件无关**：同一份文本永远得到同一棵 CST（C4.1）。唯一的上下文是**文本本身**：行首字符、缩进，以及直接所属指令的**名字**（`@state` / `@persistent` / `@match`，见 §5）。 |
| I3 | **区间**：偏移以 UTF-16 码元计，半开区间 `[start, end)`。绿树不存位置，红树（`SyntaxNode` / `SyntaxToken`）按需计算。 |
| I4 | **token 非空**：每个 token 至少一个码元。缺失的必需成分不产生 token，只产生诊断。 |
| I5 | **节点可以为空**：`Arguments` 在没有参数时为零长度节点；缺少名字时可能出现零长度的 `Error`。 |
| I6 | **紧区间**：行级以下的节点（§4 及之后）**首尾都不是空白**。空白是相邻兄弟之间的 `Whitespace` token，归属于同时包含两侧的最小节点。 |
| I7 | **永不抛出**：任意输入（含半截代理对、深嵌套、超长行）都返回一棵树。行内语法（括号、表达式、文内标签）嵌套超过 128 层时，剩余内容收进 `Error`（HS1012）；缩进层级没有上限（块结构是迭代构造的）。 |

---

## 2. 树的层次

```
SourceFile
├─ Bom?
├─ 语句*                      ← 第一个标签之前：@state / @persistent / @data、注释、空行
└─ GlobalSection*
   ├─ 前导琐碎*  LabelLine(#)  语句*
   └─ LocalSection*
      └─ 前导琐碎*  LabelLine(##)  语句*
```

- **语句**（statement-level element）是可以出现在 `SourceFile`、`GlobalSection`、`LocalSection`、`Block`、`ErrorBlock` 中的元素：所有 `*Line` 节点（`FenceLine` 除外）、`SpeakerBlock`、`RawBlock`。
- 遇到 `##` 之后，直到下一个标签之前的语句都属于这个 `LocalSection`；全局段落的正文不能在局部段落之后"续上"。
- `##` 出现在任何 `#` 之前时，解析器补一个**没有 `LabelLine` 的** `GlobalSection` 来容纳它，并报 HS1013。
- 缩进中的标签不开启段落：它作为普通语句留在所在的块里，并报 HS1005。

### 2.1 行节点的通用形状

每个物理行恰好对应一个行节点（`RawBlock` 内的行除外，见 §3.9）。行节点的子元素顺序固定：

```
[Whitespace 缩进]  行首内容…  [ModifierGroup…]  [Whitespace] [Comment]  [Newline]  [Block | ErrorBlock]
```

- **缩进**：行首的空格（以及需要报错的 Tab / U+3000）是该行的第一个 token。没有缩进时不存在这个 token。
- **行尾注释**：只有非文本行（标签、指令、`$`、`->`、列表项、属性行）可以带。判定规则：`//` 前面是空白，且不在字符串或文内标签之内（括号不影响判定，所以未闭合的括号不会吞掉注释）。注释 token 包含 `//` 到行尾的全部内容（不含换行）。
- **Newline**：`\n`、`\r\n` 或 `\r` 原样保存；文件最后一行没有换行时不存在这个 token。
- **嵌套块**：一行拥有缩进更深的后续行时，`Block`（或 `ErrorBlock`）是该行节点的**最后一个子元素**，位于 `Newline` 之后。因此一个拥有块的行节点，其区间覆盖整个块。

---

## 3. 语句节点

### 3.1 `LabelLine`

```
"#" | "##"   Whitespace?   Identifier?   ParameterList?   Whitespace? Comment?   Newline?
```

- `ParameterList`：`"(" (Identifier ("," Identifier)*)? ")"`，其间可以有空白；缺少 `)` 时没有对应 token。
- 标签行不能带修饰符，不能拥有块（后续更深的行进入 `ErrorBlock`）。

### 3.2 `CommandLine`

```
"@"  名字  [Whitespace 参数部分]  (Whitespace ModifierGroup)*  …  [Block | ErrorBlock]
```

- **名字**：`Identifier`；写成全称（`@room.hotspot`）时是一个 `Path` token。名字之后必须是空白或行尾（HS1008）。
- **参数部分**由名字决定。这是一个**固定的核心集合**，与插件无关：

| 指令 | 参数部分 |
|---|---|
| `if` `elif` `match` | 一个表达式节点（§6） |
| `set` | `Assignment` 或 `CallStatement`（§3.3） |
| `for` | `ForClause`：`Identifier Whitespace Keyword("in") Whitespace 表达式` |
| 其他所有指令 | `Arguments`（§4.1），没有参数时为零长度节点 |

- 修饰符组的识别见 §4.4。
- 指令行总是可以拥有 `Block`；块体是否被允许、允许什么内容，由绑定阶段按 schema 判断。

### 3.3 `StateLine`

```
"$"  Whitespace?  (Assignment | CallStatement)  …
```

- `Assignment`：`目标 Whitespace? Operator Whitespace? 表达式`，运算符为 `=` `+=` `-=` `*=` `/=`。目标不是 `IdentifierExpression` / `MemberExpression` / `IndexExpression` 时报 HS1008，但节点形状不变。
- `CallStatement`：只有一个 `CallExpression` 子节点（`$ give("灯泡")`）。既不是赋值也不是调用时，仍然产生 `CallStatement`，内含解析到的表达式，并报 HS1008。
- `$` 行没有修饰符，不能拥有块。

### 3.4 `JumpLine`

```
"->"  Whitespace?  目标  (Whitespace ModifierGroup)*  …
```

目标是以下之一：

- `Value`，内含 `Identifier`（`walk_home`）或不含 `/` 的 `Path`（`.penalty`、`trial_start.penalty`）；
- `ExpressionValue`（`$(v.script + ".let_in")`）。

其他形式报 HS1008，节点照常保留。跳转行不能拥有块。

### 3.5 `ListItem`

```
"-"  Whitespace  内容  (Whitespace ModifierGroup)*  …  [Block]
```

- **内容**默认是文本内容（§7），例如选项文字。
- **直接所属指令是 `@match` 时**，内容是一个值（§4.2），例如 `- "lent"`、`- 3`、`- *`。这里的值不能是列表：行尾前面有空白的 `[…]` 总是修饰符组（§4.4）。
- 列表项可以拥有块；块为空等于什么都不做。

### 3.6 `TextLine` 与 `SpeakerBlock`

```
TextLine      =  [SpeakerPrefix Whitespace?]  文本内容  [Whitespace]  Newline?
SpeakerBlock  =  SpeakerPrefix  [Whitespace]  Newline?  Block
```

- 任何不以符号开头的行都是 `TextLine`。冒号前的部分符合 `SpeakerPrefix` 语法时产生该节点，**无论说话人是否是已定义的角色**（C4.2：候选台词）。
- `SpeakerPrefix` 之后只有空白、并且下一行更深时，这一行的种类变为 `SpeakerBlock`。只有 `hina:` 而没有更深的后续行时，它仍是 `TextLine`（文本内容为空），由降解阶段报错。
- 文本行中间的 `//` 是普通文字，文本行**没有**行尾注释。行尾空白是一个单独的 `Whitespace` token，不属于 `Text`。
- 文本行不能拥有块：更深的后续行进入 `ErrorBlock`（HS1004）。

### 3.7 `BlockLine`（说话人块内的行）

```
[Whitespace 缩进]  [BlockPrefix Whitespace]  文本内容  [Whitespace]  Newline?
```

- `SpeakerBlock` 的 `Block` 中，除空行和注释行以外的每一行都是 `BlockLine`，**不再按行首符号分类**：`@show` 在这里是台词文字（由 lint 提示疑似漏写）。
- 以 `//` 开头的整行仍然是 `CommentLine`（§3.10）。需要以 `//` 开头的台词写成 `\//`。
- `BlockPrefix`：一个或多个 `Attribute` / `Action`，彼此以空白分隔，**必须以空白结束**才算前缀（`.blush 是我` 有前缀；`.5 秒` 没有）。
- `BlockLine` 不能拥有块。

### 3.8 `EscapedLine` 与 `PropertyLine`

```
EscapedLine   =  Escape("\")  文本内容  …
PropertyLine  =  Identifier  Whitespace?  "="  Whitespace?  属性值  …
```

- `EscapedLine` 的首个 `\` 是单独的 `Escape` token，其余部分按文本内容解析。
- `PropertyLine` **只**出现在指令行直接拥有的 `Block` 中（列表项的块里，`k=v` 是普通文本），判定为 `标识符 =`（`==` 不算）。
- 属性值：直接所属指令是 `@state` / `@persistent` 时是表达式（§6），否则是值（§4.2）。
- 属性行没有修饰符，不能拥有块。

### 3.9 `RawBlock` 与 `FenceLine`

```
RawBlock   =  FenceLine  RawText*  FenceLine?
FenceLine  =  [Whitespace]  Punctuation("```")  [RawText 信息串]  [Newline]
```

- 以 ```` ``` ```` 开头的行开启原始文本块；块内每个物理行是**一个** `RawText` token，**包含**它的缩进和换行，不做任何分类、诊断或缩进检查。
- 结束围栏必须与开启围栏**同一列**，且该行只有 ```` ``` ```` 和 ASCII 空白。遇到比开启围栏更浅的非空行、或到达文件末尾时，块在此结束并报 HS1006。
- `RawBlock` 是语句级元素，通常是指令 `Block` 的唯一内容。出现在指令块体以外时报 HS1007，但结构相同。
- 去掉内容的公共缩进（以开启围栏所在列为准）是降解阶段的工作，不是 CST 的。

### 3.10 `CommentLine` 与 `BlankLine`

```
CommentLine  =  [Whitespace]  Comment  [Newline]
BlankLine    =  [Whitespace]  [Newline]
```

- `CommentLine` 和 `BlankLine` 是**琐碎行**：它们从不拥有块，也不影响其他行的归属。归属规则见 §8。

### 3.11 `Block` 与 `ErrorBlock`

- 子元素都是语句级元素，第一个子元素从某个物理行的行首开始。
- `Block`：所有者是允许拥有块的行（`CommandLine`、`ListItem`、`SpeakerBlock`）。
- `ErrorBlock`：所有者不允许拥有块（文本、标签、跳转、`$`、属性、`BlockLine`），或者文件开头 / 段落开头就出现了缩进。报 HS1004，内容照常解析，便于编辑器继续显示。

---

## 4. 行内结构：参数、值、前缀、修饰符

### 4.1 `Arguments`

元素之间以 `Whitespace` 分隔，每个元素是以下之一：

| 节点 | 形状 | 例子 |
|---|---|---|
| 值节点（§4.2） | | `hina.smile`、`1.3`、`fade(1s)` |
| `NamedArgument` | `Identifier Operator("=") 值`，`=` 两侧**不能**有空白（HS1008） | `timer=180s` |
| `PrepositionArgument` | `Keyword(介词) Whitespace 值` | `with fade(1s)`、`as result` |

- 介词是固定集合：`at with to on as from in`，后面跟空白或位于行尾（位于行尾时缺少值，报 HS1008）。
- **标志**（`loop`、`wait`）在 CST 中就是只含 `Identifier` 的 `Value`；它是标志还是位置参数，由绑定阶段按 schema 决定。
- 无法继续解析时，剩余内容收进末尾的 `Error`（HS1011）。

### 4.2 值节点

| 节点 | 子元素 |
|---|---|
| `Value` | 恰好一个：`Identifier` / `Path` / `Number` / `Duration` / `Color` / `Operator("*")` token，或一个 `StringValue` 节点 |
| `StringValue` | `Quote  文本内容  Quote?`（未闭合时报 HS1009） |
| `ListValue` | `"[" (值 ("," 值)*)? "]"` |
| `CallValue` | `(Identifier \| Path) "(" (值 ("," 值)*)? ")"` |
| `ExpressionValue` | `"$(" 表达式 ")"` |
| `Error` | 无法识别的值；最多吞掉一个字符以保证前进 |

- `Path`：含 `.` 或 `/` 的点分 / 斜杠标识符，可以以 `.` 开头（`bgm/afterschool`、`hina.uniform.shy`、`.penalty`）。
- `Number` 可以带负号；`Duration` 是带 `s` / `ms` 后缀的数字；`Color` 是 `#rgb` / `#rrggbb`。
- 字符串只能用双引号；单引号字符串报 HS1011，内容收进 `Unknown`。

### 4.3 说话人前缀

```
SpeakerPrefix  =  (Identifier | StringValue)  Attribute*
                  [Whitespace DisplayName]  (Whitespace Action)*  Whitespace?  Punctuation(":" | "：")
DisplayName    =  Keyword("as")  Whitespace  StringValue
Attribute      =  "."  Identifier
Action         =  "~"  (Value | CallValue | Error)
BlockPrefix    =  (Attribute | Action)  (Whitespace (Attribute | Action))*
```

- 前缀是**投机解析**的：整个前缀匹配成功才提交，否则这一行从头按纯文本解析，不留下任何诊断。
- `Action` 之前必须有空白（`hina~jump:` 不是前缀）。动作名只能是标识符：`Value` 中只有 `Identifier`，`CallValue` 的名字也只能是 `Identifier`。
- `as` 之后的空白只认 ASCII 空格和 Tab。

### 4.4 `ModifierGroup`

```
"["  Whitespace?  Identifier  [Whitespace 表达式]  Whitespace?  "]"
```

- 只在 `CommandLine`、`ListItem`、`JumpLine` 上识别：**从行尾（去掉注释和行尾空白后）往前**，连续的、前面有空白的顶层 `[…]` 组都是修饰符组（C4.2）。
- 因此 `@if list[0]` 中的 `[0]` 是表达式的一部分，`- 选项 [if x]` 中的 `[if x]` 是修饰符组；列表项文字需要以方括号结尾时写成 `\[…]`。
- 修饰符名是否存在、是否允许出现在这里，由绑定阶段判断（C4.3）。

---

## 5. 依赖指令名的语法

解析器只在以下位置看指令名，而且只看**直接所属**的那一条指令（`Block` 的所有者）。这些名字都是核心指令，不能由插件提供，因此不违反 I2。

| 位置 | 名字 | 效果 |
|---|---|---|
| 指令行的参数部分 | `if` `elif` `match` `set` `for` | §3.2 |
| `PropertyLine` 的值 | `state` `persistent` | 表达式而不是值 |
| `ListItem` 的内容 | `match` | 值而不是文本 |

写成全称（`@core.if`）时不触发这些规则：核心指令没有全称。

---

## 6. 表达式

| 节点 | 形状 |
|---|---|
| `LiteralExpression` | `Number`、`StringValue`、或 `Keyword`（`true` `false` `null`） |
| `IdentifierExpression` | `Identifier` |
| `UnaryExpression` | `Operator("!" \| "-" \| "not")  表达式` |
| `BinaryExpression` | `表达式  Operator  表达式` |
| `ConditionalExpression` | `表达式 "?" 表达式 ":" 表达式` |
| `ParenthesizedExpression` | `"(" 表达式 ")"` |
| `ArrayExpression` | `"[" (表达式 ("," 表达式)*)? "]"` |
| `ObjectExpression` | `"{" (ObjectProperty ("," ObjectProperty)*)? "}"` |
| `ObjectProperty` | `(Identifier \| StringValue) ":" 表达式` |
| `MemberExpression` | `表达式 "." Identifier` |
| `IndexExpression` | `表达式 "[" 表达式 "]"` |
| `CallExpression` | `表达式 "(" (表达式 ("," 表达式)*)? ")"` |
| `Error` | 无法识别的操作数 |

- 二元运算符的优先级从低到高：`?? || or` < `&& and` < `== !=` < `< <= > >= in` < `+ -` < `* / %`；全部左结合。三元运算符最低，右结合。
- `??` 与 `&& || and or` 不加括号混用时报 HS1014，树的形状照常按优先级构造。
- 括号保留为 `ParenthesizedExpression`；`and` / `or` / `not` 保留原写法。规范化（例如 `and` → `&&`）是降解阶段的工作。
- 表达式中的字符串仍然是 `StringValue`；其中出现的文内标签由降解阶段报错。

### 6.1 函数 schema 与效果绑定

`FunctionSchema` 包含 `minArgs: number`、`maxArgs?: number` 与 `effect?: 'read' | 'random' | 'write'`；省略 `effect` 按 `read`。内置 `random`、`randint`、`pick` 声明为 `random`，其他内置函数为 `read`。插件收集保留 `effect`，`createRegistry` 通过 `registry.problems` 的 HS2145 报告非法效果值；此项不校验其他函数 schema 字段。

绑定器允许独立调用语句（无 target 的 `core.set`）最外层调用 `write` 函数；其参数及其他表达式不允许 `write`。`IRValue` 标为 `reactive: true` 的表达式只允许 `read`，包含嵌套和未执行分支中的调用。`@when` 尚未实现，后续复用响应式检查。文本值的插值、标签参数、动作参数、内联指令参数和文字列表项同样只允许 `read`，由同一个表达式位置检查报告 HS2220；`text` 参数的 `$(…)` 写法也受此约束。效果不会写入 IR，不改变执行签名或锁文件。

`ArgSchema.default?: JsonValue` 为运行时补齐的 JSON 默认值，`CommandSchema.waits?: boolean` 为默认动效等待标志，`foreground?: boolean` / `yieldable?: boolean` 为前台指令与可让出停靠标志；这些字段不写入 IR。`createRegistry` 通过现有 `registry.problems` 报告非法默认值（HS2146）和非布尔 waits/foreground/yieldable（HS2147，消息包含字段名），包含嵌套参数、事件、标签与返回 schema 的默认值。

公共导出 `textArguments(schema): Set<string>` 是执行签名、文本哈希与 VM 参数保存分区共用的分类。测试环境通过专用 `@hoshigraph/script/testing` 导出 `samplePlugins`、`sampleCharacters`、`testEnvironment`，不进入主入口。

`IRProgram` 的程序级字段为 `version`、`files`、`labels`、`state`、`persistent`、`data`、`plugins`、`renames`。`compile()` 将输入锁文件的 `labelRenames` 按迁移收集顺序去重写入 `renames`，无记录时为 `[]`。公共纯函数 `renameLabel(name, exists, renames): string` 与类型 `LabelRename` 供 ID 迁移及 VM 共用；改名规则见 [D122](../../docs/09-decisions.md)、[C5](../../docs/12-core-contracts.md#c5-执行位置与行-id)。

公共导出 `canonicalJson(value: JsonValue): string` 复用现有规范 JSON 实现，供运行时文字转换使用。`fnv1a64(text: string): string` 是签名、ID 与运行时结构哈希共用的 UTF-8 FNV-1a64 实现，返回 16 位十六进制字符串。`jsonErrorPath(value: unknown): string | null` 返回首个非法 JSON 值的 JSON 指针（空字符串代表根，null 代表合法），与 `isJsonValue` 共用不执行访问器或 toJSON 的遍历。

---

## 7. 文本内容与文内标签

文本内容出现在 `TextLine`、`BlockLine`、`EscapedLine`、默认的 `ListItem`、以及每个 `StringValue` 中，是以下元素的序列：

| 元素 | 形状 |
|---|---|
| `Text` token | 连续的普通字符 |
| `Escape` token | `\` 加一个字符，或 `{{` / `}}` |
| `InlineTag` | `"{" Identifier ["=" Whitespace? 值] "}"`，例如 `{w=0.5}`、`{ruby=ひな}` |
| `ClosingTag` | `"{" "/" Identifier "}"` |
| `Interpolation` | `"{" "$" Whitespace? 表达式 "}"` |
| `InlineAction` | `"{" "~" (Value \| CallValue) "}"` |
| `InlineCommand` | `"{" "@" 名字 Whitespace Arguments "}"`（名字规则同 §3.2） |

- 标签的边界先于内容确定：`{` 到与之配对的 `}` 为止，期间计入嵌套的 `{}`，跳过引号和转义。找不到配对的 `}` 时，`{` 作为 `Text` 保留并报 HS1010。
- 成对标签是否配对、标签名是否存在，由降解 / 绑定阶段判断；CST 只记录开、闭标签本身。
- 转义保持未解码的原文。

---

## 8. 琐碎内容的归属

这一节决定注释、空行、空白落在树的哪个位置。编辑器在卡片模式下依赖它保留注释，格式化器依赖它输出稳定的结果。

### 8.1 行内空白与注释

- 缩进：所在行节点的第一个 token。
- 行内空白：相邻兄弟之间的 `Whitespace` token，归属于同时包含两侧的最小节点（I6）。
- 行尾注释：所在行节点的子元素，位于内容和修饰符之后、`Newline` 之前。
- BOM：`SourceFile` 的第一个子元素。

### 8.2 代码行、注释行与空行

把物理行分成三类：**代码行**（除注释行、空行以外的所有行）、**注释行**、**空行**。只有代码行决定块结构：

1. 代码行按缩进栈归属：比当前块深则在前一个代码行上开块，回退则出栈；回退到栈中不存在的列时，恢复到最近的较浅一层并报 HS1003。
2. 注释行和空行**从不**开块、出栈或报缩进错误（HS1003 / HS1004），也不会成为"前一个代码行"。
3. 设注释行之后的第一个代码行为 *N*（没有则视为文件末尾，列为 0）：
   - 如果 *N* 会在前一个代码行上开一个新块，这个块**提前打开**，注释行放进这个新块；
   - 否则，注释行放进当前栈中**列不大于注释列的最深一层**，但不能浅于 *N* 将要落入的那一层（否则 *N* 会被打印到注释之前，破坏无损性）；
   - 同一串琐碎行中，后一个注释的落点不能比前一个注释更深（否则它会被打印到前一个注释之前）。例如块之后先有列 0 注释、再有列 4 注释时，两者都落在列 0 的层级。
4. 空行跟随它之后的第一个非空行（注释行或代码行）放置；文件末尾的空行留在当前段落层级。

举例：

```
@choice
    - 相信
        $ a += 1
    // 选项之间的注释        → @choice 的 Block（列 4）
  // 列 2 的注释             → 仍是 @choice 的 Block：下一行 @on 还在里面
    @on timeout
        -> x
    // 块尾注释              → @choice 的 Block
-> y

@if x
// 被注释掉的第一行          → @if 的 Block（提前打开）
    -> a
```

### 8.3 段落前导琐碎

开启段落（`#` / `##`）时，段落层级末尾**紧挨着**标签的那串注释行（按 §8.2 落在段落层级的注释，不论所在的列），连同它们之前的空行，一起移入新段落，排在 `LabelLine` 之前。注释与标签之间隔着空行时，注释不移动，只移动空行。归属只取决于层级、不取决于列，所以格式化器按层级重排缩进后归属不变（§10.3）。

```
@end
                             → GlobalSection(walk_home) 的前导
// 回家路上                  → GlobalSection(walk_home) 的前导
# walk_home
```

---

## 9. 诊断

解析器只报告语法诊断（HS1001–HS1014），代码与英文消息集中在 [src/diagnostics.ts](src/diagnostics.ts)。每个物理行上同一代码最多出现一次；投机解析失败时，期间产生的诊断全部撤销。带 `fix` 的诊断（全角符号、缩进字符）给出可以直接应用到原文的替换。

| 代码 | 含义 |
|---|---|
| HS1001 | 行首全角符号 `＠ ＄ ＃ －`（附修正） |
| HS1002 | 缩进中有 Tab 或 U+3000（附修正） |
| HS1003 | 回退到不存在的缩进层级，或缩进宽度与推断值不符 |
| HS1004 | 缩进的行没有可以拥有块的所有者 |
| HS1005 | 缩进中的标签 |
| HS1006 | 原始文本块没有结束围栏 |
| HS1007 | 原始文本块不在指令块体内 |
| HS1008 | 缺少必需的名字、值、操作数或分隔符 |
| HS1009 | 字符串没有闭合 |
| HS1010 | 文内标签没有闭合 |
| HS1011 | 无法解析的行尾内容，或单引号字符串 |
| HS1012 | 超过 128 层嵌套 |
| HS1013 | 局部标签之前没有全局标签 |
| HS1014 | `??` 与逻辑运算符不加括号混用 |

### 9.1 函数效果诊断

| 代码 | 含义 | 位置 |
|---|---|---|
| HS2145 | 函数 schema 的 `effect` 不是 `read`、`random` 或 `write` | `registry.problems`，附插件名，无源码区间 |
| HS2218 | `write` 函数未处于无目标调用语句的最外层 | 调用表达式 |
| HS2146 | 参数 default 不是 JSON 值 | `registry.problems`，附插件名，无源码区间 |
| HS2147 | 指令 waits/foreground/yieldable 不是布尔值 | `registry.problems`，附插件名，无源码区间 |
| HS2148 | 插件函数与内置函数同名，跳过该注册 | `registry.problems`，附插件名，无源码区间 |
| HS2220 | 文本表达式调用 `random` 或 `write` 函数 | 调用表达式 |
| HS2219 | 响应式表达式调用 `random` 或 `write` 函数 | 调用表达式 |

以上错误均阻止生成 `program`。响应式位置的写调用报告 HS2219，文本位置报告 HS2220，均不重复报告 HS2218。

---

## 10. 格式化器

```ts
import { format } from '@hoshigraph/script'

const { text, diagnostics } = format(source)   // 纯函数，不接收插件、schema 或配置
format(text).text === text                     // 幂等
```

用户可见的规范形式见 [docs/02 §12.2](../../docs/02-script-language.md)。本节是实现必须满足的规则。

### 10.1 不变量

| # | 规则 |
|---|---|
| F1 | **只改空白**：输出与输入（经过 F3 的修正之后）相比，只有 `Whitespace`、`Newline`、`Bom` token、`BlankLine` 行、`RawText` 的前导空格可以不同；其他 token 的种类和文字逐个相同。 |
| F2 | **结构不变**：输出重新解析后，与输入（经过 F3 的修正之后）的**结构指纹**相同。指纹是去掉 `Whitespace` / `Newline` / `Bom` token 与 `BlankLine` 节点之后的树，`RawText` 取相对于开启围栏所在列的内容（与降解的去缩进规则相同）。实现每次都做这个检查；不相同时返回原文和一个 HS4001 错误，不抛出。 |
| F3 | **两种修正**：先应用解析器给出的 HS1001（行首全角符号）与 HS1002（缩进字符）修正，重新解析，再格式化。不应用其他任何修正。 |
| F4 | **幂等**：`format(format(x).text).text === format(x).text`，对有语法错误的输入同样成立。 |
| F5 | **永不抛出**，与插件无关；`diagnostics` 是输出文本的语法诊断（说明哪些行没有被格式化），加上可能的 HS4001。 |

### 10.2 有语法错误时

- **出错的行**（与任何一个错误诊断的区间相交的物理行）除缩进外原样保留，包括行尾空白：未闭合的字符串会吞到行尾，删掉行尾空白就改变了内容。
- **缩进类错误** HS1003–HS1006 存在时，整个文件的缩进保持原样（F3 已经把 Tab 和全角空格换成了空格）：这时块结构本身不确定，按树重排缩进可能改变作者的意图。
- 其他行照常格式化。块结构只由缩进决定（§8.2），行内容的错误不影响别的行归属，所以逐行处理是安全的。

### 10.3 缩进

- 一行的**层级**是它外面 `Block` 的个数（缩进重排只在没有 HS1004 时进行，所以不会遇到 `ErrorBlock`）。缩进写成 `层级 × 4` 个空格。
- 注释行按它在树中所属的块定层级：§8.2 的归属规则保证，按层级重排后重新解析，注释仍落在同一个块里。
- 空行不写缩进。
- 原始文本块：围栏行按层级缩进，结束围栏与开启围栏同列；内容行整体平移同样的列数 Δ。Δ < 0 时，非空的内容行开头至少有 |Δ| 个空格（否则它会结束原始文本块）；只含空白的内容行原样保留。内容行的其余部分（包括行尾空白）一律不动。如果某个非空内容行开头不足 |Δ| 个 ASCII 空格，这个原始文本块连同围栏保持原来的列。

### 10.4 空行与换行

- 换行符一律写成 `\n`（包括原始文本块内）；删除 BOM；文件末尾恰好一个换行，空文件保持为空。
- 删除文件开头的空行、文件末尾的空行、以及作为块的第一批子元素的空行（§8.2 第 4 条：空行跟随其后的第一个非空行归属）。
- 连续的空行：顶层（层级 0）最多保留 2 行，块内最多保留 1 行。格式化器从不插入空行。

### 10.5 行内空白

规则按节点定义，适用于没有错误的行；任何规则都只替换、插入或删除两个 token 之间的 `Whitespace`。

| 位置 | 规则 |
|---|---|
| 行尾 | 删除行尾的 `Whitespace`（行尾注释之后不会有空白：注释到行尾为止） |
| 行尾注释之前 | 原样保留（便于对齐） |
| `$`、`->`、`-`、`#` / `##` 之后 | 恰好一个空格 |
| `CommandLine` | 名字与参数部分之间一个空格；`Arguments` 的元素之间一个空格；`PrepositionArgument` 的介词与值之间一个空格 |
| `ModifierGroup` | 每组之前一个空格；`[` 之后、`]` 之前无空白；名字与表达式之间一个空格 |
| `PropertyLine` | 直接所属指令是 `@state` / `@persistent` 时 `=` 两侧各一个空格，否则无空白 |
| `ForClause` | 各成分之间一个空格 |
| `Assignment`、`BinaryExpression`、`ConditionalExpression` | 运算符两侧各一个空格 |
| `UnaryExpression` | `not` 之后一个空格；`!`、`-` 之后有空白时规范为一个空格，没有时不加（删除会让 `- 1` 变成数字字面量 `-1`，改变结构） |
| 括号类：`ParenthesizedExpression`、`CallExpression`、`IndexExpression`、`ArrayExpression`、`CallValue`、`ListValue`、`ExpressionValue`、`ParameterList` | 开括号之后、闭括号之前无空白；名字与 `(` 之间无空白 |
| `ObjectExpression` | 非空时 `{` 之后、`}` 之前各一个空格，`ObjectProperty` 的 `:` 之前无空白、之后一个空格；空对象写成 `{}` |
| 逗号（所有列表） | 逗号之前无空白；之后原来有空白时规范为一个空格，没有时不加 |
| `SpeakerPrefix` | `Attribute` 紧贴前一个成分；`DisplayName`、每个 `Action` 之前一个空格；`as` 之后一个空格；冒号之前无空白 |
| 说话人前缀之后 | `:` 之后一个空格，`：` 之后无空白；`SpeakerBlock` 的冒号之后到行尾无空白 |
| `BlockPrefix` | 元素之间一个空格，与台词之间一个空格 |
| `InlineTag` / `Interpolation` / `InlineAction` / `InlineCommand` | `{` 与标签成分之间无空白；`=` 之后、`$` 之后无空白；`{@名字 参数}` 名字与参数之间一个空格，参数按 `Arguments` 的规则 |
| `Text`、`StringValue` 的内容、`Comment`、`RawText` | 不动 |

---

## 11. 控制流检查与 lint

编译器在绑定之后做两类检查，都只产生诊断，不改变 CST、AST 或 IR：

| 层 | 代码 | 输入 | 何时运行 | 级别 |
|---|---|---|---|---|
| 控制流检查（语言规则） | HS24xx | IR + schema | 之前的阶段没有错误时 | 固定，不能关闭 |
| lint（启发式） | HS41xx | CST / AST 规则：CST、AST、注册表；程序规则：IR 与控制流事实 | CST / AST 规则总是运行；程序规则与控制流检查同时运行 | 默认见 `diagnostics.ts` 的级别表，可以被 `CompileInput.lint` 改写或关闭 |

两类诊断都参与"有没有错误"的判断：被改成 `error` 的 lint 和其他错误一样阻止生成程序与锁文件。lint 规则在 M1 不能由插件提供，也没有行内抑制注释。

### 11.1 控制流声明

指令 schema 的 `flow` 声明执行完这条指令之后，控制能否到达下一条语句。核心指令也用同一个字段声明（`bind/builtins.ts`），检查本身不按指令名做特殊处理。

| `flow` | 能继续的条件 | 例子 |
|---|---|---|
| `next`（默认） | 总是 | `@show`、`@call`、`@for`、`@timer`、`@debate` |
| `never` | 从不 | `@jump`、`@end`、`@break`、`@continue`、`@resolve` |
| `body` | 块体能执行到末尾 | `@parallel`、`@nvl` |
| `select` | 没有无条件的分支臂，或者某个分支臂能执行到末尾 | `@if`、`@match`、`@choice` |
| `resolve` | 块体、列表项或处理器中有 `@resolve` 以它为目标 | `@room` |

- **分支臂**是 `branches`、`items`、`handlers` 的每一个元素。**无条件**的分支臂：没有条件的分支（`@else`）；没有 `[if]` 的列表项，并且它的标签是文字型（`items.label: 'text'`）或通配 `*`。值型列表项（`@match` 的 `- "lent"`）本身就是条件。处理器总是有条件的。
- 一个语句序列**能执行到末尾**，当且仅当其中每条语句都能继续。
- `@resolve` 的目标与绑定阶段 HS2125 的判断一致：最近的、由插件提供的块指令。
- `flow` 是保守的：插件不声明时视为 `next`。块只能靠跳转离开、但没有声明 `resolve` 的插件，会让写在段落末尾的这个块被误报为贯穿。

### 11.2 段落可能在什么情况下执行

只使用**静态**目标（`{ ref: 'label' }`）；动态目标（`$(…)`）不产生任何边，因此两个集合都只包含能证明的情况，不会因为动态目标误报。

- **调用之外**（NC）：入口段落（`CompileInput.entry`；编译器没有默认值，未提供或不存在时没有入口根。默认的 `start` 属于项目配置，由 CLI 从 `hoshi.config.ts` 传入）、所有 `-> x [reset]` 的目标，以及从 NC 中的段落经过不带 `[reset]` 的 `->` 到达的段落（闭包）。段落内任何位置的跳转都算，包括块体、列表项、分支和处理器中的跳转。
- **调用之中**（MC）：所有 `@call` 的目标、`_title`（宿主像 `@call` 一样调用它，见 [05 §6](../../docs/05-rendering-ui.md)），以及从 MC 中的段落经过不带 `[reset]` 的 `->` 到达的段落。
- 一个段落可以同时属于两者。

### 11.3 规则

| 代码 | 规则 | 区间 | 修正 |
|---|---|---|---|
| HS2401 | 段落属于 NC，并且它的正文能执行到末尾 | 正文的最后一条语句；正文为空时是标签行 | 无 |
| HS2402 | 从 `_title` 经静态调用、跳转可达的代码包含 `@end`、`[reset]` 或持久变量赋值（含成员、下标） | 违规语句 | 无 |
| HS4101 | 不带说话人前缀的 `TextLine`，在内容前加上 `@` 后：作为单独一行解析为没有语法诊断的 `CommandLine`；名字唯一地对应一条已注册的指令；参数与修饰符按这条指令的 schema 绑定没有诊断（不检查所在位置和块体） | 文本内容 | 在内容前插入 `@` |
| HS4102 | 说话人块中没有 `BlockPrefix` 的 `BlockLine`，它的内容作为单独一行解析时，第一条语句不是 `TextLine` / `EscapedLine`（即会成为指令、`$`、`->`、列表项或标签） | 文本内容 | 无（可能想移出块，也可能想用 `\` 保留为台词） |
| HS4103 | 段落 L 属于 MC，L 中不带 `[reset]` 的静态 `->` 的目标 T 不在 L 所属的全局段落内，并且 T 属于 NC | 跳转语句 | 无 |
| HS4104 | 语法错误恢复产生的元素（`Error` 节点、`Unknown` token）中出现全角标点：U+FF01–U+FF5E、`“` `”`、`、`、U+3000 | 每个物理行一条，覆盖第一个到最后一个这样的字符 | 只替换这些字符：U+FF01–U+FF5E 减去 0xFEE0，`“` `”` 变为 `"`，`、` 变为 `,`，U+3000 变为空格 |
| HS4105 | 无头运行、布局或截图中，非背景节点越出安全区 | 当前停靠处，同一节点边界框不变时只报一次 | 无 |

- HS4101、HS4102 用解析器自己判断"作为单独一行是什么"，不另写一套行首规则；HS4101 复用绑定阶段的参数绑定，不另写一套参数匹配。
- HS4103 只在 T 也会在调用之外执行时提示：这时作者多半以为 `->` 会离开调用，实际上 T 结束时会返回调用者；只在调用之中使用的辅助段落不提示。

---

## 12. 目录

```
src/
├─ syntax/        绿树 / 红树、SyntaxKind、print / debugDump、LineIndex
├─ parser/        scanner（物理行）→ block（缩进栈与段落）→ line（行分类）
│                 → prefixes / values / expression / inline（行内语法）
├─ ast/ lower/    降解：CST → AST
├─ bind/          绑定：AST + schema → IR
├─ ir/            IR 类型、执行签名、文本划分、源码映射
├─ lock/          .hoshi.lock 与行 ID 迁移
├─ format/        格式化器（§10）
├─ flow/          控制流检查（§11.1–§11.2，HS24xx）
├─ lint/          lint 规则与运行器（§11.3，HS41xx）
├─ diagnostics.ts 全部诊断代码、消息与级别表
└─ __snapshots__/ 压测样例的 CST 快照（夹具直接读取 docs/syntax-stress-test）
```

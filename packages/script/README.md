# @hoshigraph/script

`.hoshi` 剧本语言的解析、降解、绑定与 IR 生成。语言规范见 [docs/02](../../docs/02-script-language.md)，语法与绑定边界见契约 [C4](../../docs/12-core-contracts.md)。

本文是 **CST 的结构规范**：降解阶段、格式化器、LSP 和 M4 编辑器都只依赖这里写明的形状。解析器的实现、快照（`src/__snapshots__/*.cst.txt`）与本文不一致时，以本文为准并修正实现；需要改变形状时，先改本文。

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

开启段落（`#` / `##`）时，段落层级末尾**紧挨着**标签的那串列 0 注释行，连同它们之前的空行，一起移入新段落，排在 `LabelLine` 之前。注释与标签之间隔着空行时，注释不移动，只移动空行。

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

---

## 10. 目录

```
src/
├─ syntax/        绿树 / 红树、SyntaxKind、print / debugDump、LineIndex
├─ parser/        scanner（物理行）→ block（缩进栈与段落）→ line（行分类）
│                 → prefixes / values / expression / inline（行内语法）
├─ diagnostics.ts 语法诊断代码与消息
└─ __snapshots__/ 压测样例的 CST 快照（夹具直接读取 docs/syntax-stress-test）
```

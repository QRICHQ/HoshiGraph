# @hoshigraph/script

Parsing, lowering, binding, and IR generation for the `.hoshi` script language. For a syntax reference, see [project/agents/syntax.md](../project/agents/syntax.md).

This document specifies **CST structure** (§1–§9), the formatter (§10), and control flow checks and lint (§11). Lowering, the formatter, the LSP, and the M4 editor rely only on the shapes specified here. If the parser implementation or snapshots (`src/__snapshots__/*.cst.txt`) disagree, update the implementation to match this document. To change a shape, update this document first.

```ts
import { parse, print, debugDump } from '@hoshigraph/script'

const { root, diagnostics } = parse(text)   // Takes no plugins, schemas, or character table
print(root) === text                         // Always true
```

---

## 1. Invariants

| # | Rules |
|---|---|
| I1 | **Lossless**: `print(root) === text`, including BOM, CRLF / CR, tabs, full-width spaces, and invalid input. Concatenating leaf tokens in source order reproduces the input. |
| I2 | **Plugin-independent**: the same text always produces the same CST. The only context is **the text itself**: the first character of a line, indentation, and the **name** of the directly enclosing command (`@state` / `@persistent` / `@match`, see §5). |
| I3 | **Ranges**: offsets count UTF-16 code units in half-open ranges `[start, end)`. The green tree stores no positions. The red tree (`SyntaxNode` / `SyntaxToken`) computes them on demand. |
| I4 | **Nonempty tokens**: each token contains at least one code unit. Missing required components produce only diagnostics. |
| I5 | **Nodes may be empty**: `Arguments` is zero-length without arguments. A missing name may produce a zero-length `Error`. |
| I6 | **Tight ranges**: nodes below line level (§4 onward) **never start or end with whitespace**. Whitespace is a `Whitespace` token between siblings and belongs to the smallest node containing both sides. |
| I7 | **Never throws**: every input (including unpaired surrogates, deep nesting, and very long lines) returns a tree. When inline syntax (parentheses, expressions, inline tags) exceeds 128 nesting levels, the remaining content goes into `Error` (HS1012). Indentation depth is unlimited because block construction is iterative. |

---

## 2. Tree hierarchy

```
SourceFile
├─ Bom?
├─ statement*                 ← Before the first label: @state / @persistent / @data, comments, blank lines
└─ GlobalSection*
   ├─ leading trivia*  LabelLine(#)  statement*
   └─ LocalSection*
      └─ leading trivia*  LabelLine(##)  statement*
```

- A **statement** (statement-level element) may appear in `SourceFile`, `GlobalSection`, `LocalSection`, `Block`, or `ErrorBlock`. This includes all `*Line` nodes except `FenceLine`, plus `SpeakerBlock` and `RawBlock`.
- After `##`, statements up to the next label belong to that `LocalSection`. A global section's body cannot resume after a local section.
- If `##` appears before any `#`, the parser inserts a `GlobalSection` **without a `LabelLine`** to contain it and reports HS1013.
- An indented label stays in its block as an ordinary statement and reports HS1005 instead of opening a section.

### 2.1 Common shape of line nodes

Each physical line corresponds to exactly one line node (except within `RawBlock`, see §3.9). Children of a line node have a fixed order:

```
[Whitespace indentation]  line content…  [ModifierGroup…]  [Whitespace] [Comment]  [Newline]  [Block | ErrorBlock]
```

- **Indentation**: leading spaces (and tabs / U+3000 requiring diagnostics) form the line's first token. Without indentation, this token is absent.
- **Trailing comments**: only non-text lines (labels, commands, `$`, `->`, list items, property lines) can carry them. `//` must follow whitespace and lie outside strings and inline tags. Parentheses do not affect recognition, so an unclosed parenthesis cannot swallow a comment. The comment token includes everything from `//` to the end of the line, excluding the newline.
- **Newline**: `\n`, `\r\n`, and `\r` are preserved verbatim. The token is absent on a final line without a newline.
- **Nested block**: when a line owns subsequent lines with deeper indentation, `Block` (or `ErrorBlock`) is the line node's **last child**, after `Newline`. The range of a line that owns a block therefore covers the entire block.

---

## 3. Statement nodes

### 3.1 `LabelLine`

```
"#" | "##"   Whitespace?   Identifier?   ParameterList?   Whitespace? Comment?   Newline?
```

- `ParameterList` has the shape `"(" (Identifier ("," Identifier)*)? ")"`, with optional intervening whitespace. A missing `)` has no corresponding token.
- A label line accepts neither modifiers nor a block. Subsequent deeper lines go into `ErrorBlock`.

### 3.2 `CommandLine`

```
"@"  name  [Whitespace arguments]  (Whitespace ModifierGroup)*  …  [Block | ErrorBlock]
```

- **Name**: `Identifier`, or one `Path` token for a fully qualified name (`@room.hotspot`). Whitespace or end of line must follow the name (HS1008).
- The name determines the **argument portion**. The following **fixed core set** is independent of plugins:

| Command | Argument portion |
|---|---|
| `if` `elif` `match` | One expression node (§6) |
| `set` | `Assignment` or `CallStatement` (§3.3) |
| `for` | `ForClause`: `Identifier Whitespace Keyword("in") Whitespace expression` |
| All other commands | `Arguments` (§4.1), a zero-length node when no arguments are present |

- See §4.4 for modifier group recognition.
- A command line can always own a `Block`. Binding uses the schema to determine whether a body is allowed and what it may contain.

### 3.3 `StateLine`

```
"$"  Whitespace?  (Assignment | CallStatement)  …
```

- `Assignment` has the shape `target Whitespace? Operator Whitespace? expression`, with operator `=` `+=` `-=` `*=` `/=`. A target other than `IdentifierExpression` / `MemberExpression` / `IndexExpression` reports HS1008 without changing the node shape.
- `CallStatement` contains a single `CallExpression` child (`$ give("light bulb")`). If the statement is neither an assignment nor a call, the parser still produces a `CallStatement` containing the parsed expression and reports HS1008.
- `$` lines accept neither modifiers nor a block.

### 3.4 `JumpLine`

```
"->"  Whitespace?  target  (Whitespace ModifierGroup)*  …
```

The target is one of the following:

- `Value` containing `Identifier` (`walk_home`) or a `Path` without `/` (`.penalty`, `trial_start.penalty`).
- `ExpressionValue` (`$(v.script + ".let_in")`).

Other forms report HS1008 and retain the node. Jump lines cannot own blocks.

### 3.5 `ListItem`

```
"-"  Whitespace  content  (Whitespace ModifierGroup)*  …  [Block]
```

- **Content** defaults to text content (§7), such as option text.
- **When the directly enclosing command is `@match`**, the content is a value (§4.2), such as `- "lent"`, `- 3`, or `- *`. This value cannot be a list: a trailing `[…]` preceded by whitespace is always a modifier group (§4.4).
- A list item may own a block. An empty block does nothing.

### 3.6 `TextLine` and `SpeakerBlock`

```
TextLine      =  [SpeakerPrefix Whitespace?]  text content  [Whitespace]  Newline?
SpeakerBlock  =  SpeakerPrefix  [Whitespace]  Newline?  Block
```

- Any line without a leading symbol is a `TextLine`. If the portion before the colon matches `SpeakerPrefix` syntax, it produces that node **regardless of whether the speaker is a defined character** (a candidate dialogue line).
- If only whitespace follows `SpeakerPrefix` and the next line is indented more deeply, the line becomes a `SpeakerBlock`. A lone `hina:` without a deeper following line remains a `TextLine` with empty text content. Lowering reports the error.
- Inside a text line, `//` is ordinary text. Text lines have **no** trailing comments. Trailing whitespace forms a separate `Whitespace` token outside `Text`.
- Text lines cannot own blocks. Subsequent deeper lines go into `ErrorBlock` (HS1004).

### 3.7 `BlockLine` (lines inside a speaker block)

```
[Whitespace indentation]  [BlockPrefix Whitespace]  text content  [Whitespace]  Newline?
```

- Inside a `SpeakerBlock`'s `Block`, every line except blank and comment lines is a `BlockLine`, **without reclassification by leading symbol**. Here `@show` is dialogue text (lint flags a possible omission).
- A whole line starting with `//` is still a `CommentLine` (§3.10). Write dialogue starting with `//` as `\//`.
- `BlockPrefix` contains one or more `Attribute` / `Action` separated by whitespace. It **must end in whitespace** to count as a prefix (`.blush It's me` has a prefix, while `.5 seconds` does not).
- `BlockLine` cannot own a block.

### 3.8 `EscapedLine` and `PropertyLine`

```
EscapedLine   =  Escape("\")  text content  …
PropertyLine  =  Identifier  Whitespace?  "="  Whitespace?  property value  …
```

- The first `\` in an `EscapedLine` is a separate `Escape` token. The rest parses as text content.
- `PropertyLine` appears **only** in a `Block` directly owned by a command line (in a list item's block, `k=v` is ordinary text). It matches `identifier =` (`==` does not qualify).
- A property value is an expression (§6) when the directly enclosing command is `@state` / `@persistent`. Otherwise it is a value (§4.2).
- Property lines accept neither modifiers nor a block.

### 3.9 `RawBlock` and `FenceLine`

```
RawBlock   =  FenceLine  RawText*  FenceLine?
FenceLine  =  [Whitespace]  Punctuation("```")  [RawText info string]  [Newline]
```

- A line starting with ```` ``` ```` opens a raw text block. Each physical line inside is **one** `RawText` token **including** indentation and newline. It undergoes no classification, diagnostics, or indentation checks.
- The closing fence must be in **the same column** as the opening fence and contain only ```` ``` ```` and ASCII whitespace. A shallower nonblank line or end of file ends the block and reports HS1006.
- `RawBlock` is a statement-level element, usually the only content of a command's `Block`. If it occurs outside a command body, it reports HS1007 with the same structure.
- Lowering removes the common indentation of the content (based on the opening fence's column). The CST preserves it.

### 3.10 `CommentLine` and `BlankLine`

```
CommentLine  =  [Whitespace]  Comment  [Newline]
BlankLine    =  [Whitespace]  [Newline]
```

- `CommentLine` and `BlankLine` are **trivia lines**. They never own blocks or affect ownership of other lines. See §8 for ownership rules.

### 3.11 `Block` and `ErrorBlock`

- All children are statement-level elements. The first child begins at the start of a physical line.
- `Block` has an owner that permits a block (`CommandLine`, `ListItem`, `SpeakerBlock`).
- `ErrorBlock` has an owner that forbids blocks (text, label, jump, `$`, property, `BlockLine`), or occurs when the file or section begins with indentation. It reports HS1004 and parses its content normally so the editor can still display it.

---

## 4. Inline structure: arguments, values, prefixes, and modifiers

### 4.1 `Arguments`

Elements are separated by `Whitespace`. Each element is one of the following:

| Node | Shape | Examples |
|---|---|---|
| Value node (§4.2) | | `hina.smile`, `1.3`, `fade(1s)` |
| `NamedArgument` | `Identifier Operator("=") value`, with **no** whitespace on either side of `=` (HS1008) | `timer=180s` |
| `PrepositionArgument` | `Keyword(preposition) Whitespace value` | `with fade(1s)`, `as result` |

- Prepositions form a fixed set: `at with to on as from in`, followed by whitespace or end of line (end of line leaves a missing value and reports HS1008).
- A **flag** (`loop`, `wait`) is a `Value` containing only an `Identifier` in the CST. Binding uses the schema to distinguish flags from positional arguments.
- If parsing cannot continue, the remainder goes into a final `Error` (HS1011).

### 4.2 Value nodes

| Node | Children |
|---|---|
| `Value` | Exactly one `Identifier` / `Path` / `Number` / `Duration` / `Color` / `Operator("*")` token or one `StringValue` node |
| `StringValue` | `Quote  text content  Quote?` (unclosed quotes report HS1009) |
| `ListValue` | `"[" (value ("," value)*)? "]"` |
| `CallValue` | `(Identifier \| Path) "(" (value ("," value)*)? ")"` |
| `ExpressionValue` | `"$(" expression ")"` |
| `Error` | Unrecognized value. Consumes at most one character to ensure progress. |

- `Path` is a dot- or slash-separated identifier containing `.` or `/`, optionally starting with `.` (`bgm/afterschool`, `hina.uniform.shy`, `.penalty`).
- `Number` may have a minus sign. `Duration` is a number with suffix `s` / `ms`. `Color` is `#rgb` / `#rrggbb`.
- Strings require double quotes. A single-quoted string reports HS1011 and its contents go into `Unknown`.

### 4.3 Speaker prefix

```
SpeakerPrefix  =  (Identifier | StringValue)  Attribute*
                  [Whitespace DisplayName]  (Whitespace Action)*  Whitespace?  Punctuation(":" | "：")
DisplayName    =  Keyword("as")  Whitespace  StringValue
Attribute      =  "."  Identifier
Action         =  "~"  (Value | CallValue | Error)
BlockPrefix    =  (Attribute | Action)  (Whitespace (Attribute | Action))*
```

- Prefix parsing is **speculative**. Commit only if the entire prefix matches. Otherwise reparse the line from the start as plain text and discard all diagnostics from the attempt.
- Whitespace is required before `Action` (`hina~jump:` is not a prefix). Motion names must be identifiers: `Value` contains only `Identifier`, and the name in `CallValue` must also be `Identifier`.
- Only ASCII space and tab count as whitespace after `as`.

### 4.4 `ModifierGroup`

```
"["  Whitespace?  Identifier  [Whitespace expression]  Whitespace?  "]"
```

- Recognized only on `CommandLine`, `ListItem`, and `JumpLine`. **Scan backward from the end of the line after removing the comment and trailing whitespace.** Consecutive top-level `[…]` groups preceded by whitespace are modifier groups.
- Thus `[0]` in `@if list[0]` is part of the expression, while `[if x]` in `- Option [if x]` is a modifier group. To end list item text with square brackets, write `\[…]`.
- Binding checks whether a modifier name exists and is allowed at this position.

---

## 5. Syntax that depends on command names

The parser reads command names only in the following positions and looks only at the **directly enclosing** command (the owner of `Block`). These names belong to core commands and cannot be supplied by plugins, preserving I2.

| Position | Names | Effect |
|---|---|---|
| Argument portion of a command line | `if` `elif` `match` `set` `for` | §3.2 |
| Value of `PropertyLine` | `state` `persistent` | Expression instead of value |
| Content of `ListItem` | `match` | Value instead of text |

Fully qualified names (`@core.if`) do not trigger these rules. Core commands have no fully qualified names.

---

## 6. Expressions

| Node | Shape |
|---|---|
| `LiteralExpression` | `Number`, `StringValue`, or `Keyword` (`true` `false` `null`) |
| `IdentifierExpression` | `Identifier` |
| `UnaryExpression` | `Operator("!" \| "-" \| "not")  expression` |
| `BinaryExpression` | `expression  Operator  expression` |
| `ConditionalExpression` | `expression "?" expression ":" expression` |
| `ParenthesizedExpression` | `"(" expression ")"` |
| `ArrayExpression` | `"[" (expression ("," expression)*)? "]"` |
| `ObjectExpression` | `"{" (ObjectProperty ("," ObjectProperty)*)? "}"` |
| `ObjectProperty` | `(Identifier \| StringValue) ":" expression` |
| `MemberExpression` | `expression "." Identifier` |
| `IndexExpression` | `expression "[" expression "]"` |
| `CallExpression` | `expression "(" (expression ("," expression)*)? ")"` |
| `Error` | Unrecognized operand |

- Binary operators in ascending precedence: `?? || or` < `&& and` < `== !=` < `< <= > >= in` < `+ -` < `* / %`. All associate to the left. The ternary operator has the lowest precedence and associates to the right.
- Mixing `??` and `&& || and or` without parentheses reports HS1014. The tree still follows precedence.
- Parentheses remain `ParenthesizedExpression`. `and` / `or` / `not` retain their spelling. Lowering handles normalization (for example, `and` → `&&`).
- Strings in expressions are still `StringValue`. Lowering reports inline tags inside them as errors.

### 6.1 Function schemas and effect binding

`FunctionSchema` includes `minArgs: number`, `maxArgs?: number`, and `effect?: 'read' | 'random' | 'write'`. Omitting `effect` implies `read`. Built-ins `random`, `randint`, and `pick` declare `random`. Other built-ins declare `read`. Plugin collection preserves `effect`, and `createRegistry` reports invalid effects through HS2145 in `registry.problems`. This check does not validate other function schema fields.

Only the outermost call of a standalone call statement (`core.set` without a target) may invoke a `write` function. Its arguments and all other expressions disallow `write`. Expressions marked `reactive: true` in `IRValue` allow only `read`, including nested calls and calls in unevaluated branches. `@when` is unimplemented and will reuse reactive checks. Interpolations in text values, tag arguments, motion arguments, inline command arguments, and text list items likewise allow only `read`. The same expression-position check reports HS2220. This also applies to the `$(…)` spelling of a `text` argument. Effects never enter IR or change execution signatures or lock files.

`ArgSchema.default?: JsonValue` is the JSON default supplied by the runtime, `CommandSchema.waits?: boolean` flags default effect waiting, and `foreground?: boolean` / `yieldable?: boolean` flag foreground commands and yieldable parks. None enter IR. `createRegistry` reports invalid defaults (HS2146) and non-boolean waits/foreground/yieldable (HS2147, with the field name) through the existing `registry.problems`. Default validation includes nested parameters, events, tags, and return schemas.

Public export `textArguments(schema): Set<string>` supplies the classification shared by execution signatures, text hashes, and VM argument save partitioning. The dedicated test entry `@hoshigraph/script/testing` exports `samplePlugins`, `sampleCharacters`, and `testEnvironment` outside the main entry.

The program-level fields of `IRProgram` are `version`, `files`, `labels`, `state`, `persistent`, `data`, `plugins`, and `renames`. `compile()` deduplicates input lock file `labelRenames` in migration collection order and writes them to `renames`, or `[]` when empty. Public pure function `renameLabel(name, exists, renames): string` and type `LabelRename` are shared by ID migration and the VM.

Public export `canonicalJson(value: JsonValue): string` reuses the existing canonical JSON implementation for runtime text conversion. `fnv1a64(text: string): string` is the UTF-8 FNV-1a64 implementation shared by signatures, IDs, and runtime structural hashes. It returns a 16-digit hexadecimal string. `jsonErrorPath(value: unknown): string | null` returns the JSON pointer to the first invalid JSON value (empty string for the root, null for valid input). It shares a traversal with `isJsonValue` that never invokes accessors or toJSON.

---

## 7. Text content and inline tags

Text content appears in `TextLine`, `BlockLine`, `EscapedLine`, the default form of `ListItem`, and every `StringValue`. It is a sequence of the following elements:

| Element | Shape |
|---|---|
| `Text` token | Consecutive ordinary characters |
| `Escape` token | `\` followed by one character, or `{{` / `}}` |
| `InlineTag` | `"{" Identifier ["=" Whitespace? value] "}"`, for example `{w=0.5}`, `{ruby=ひな}` |
| `ClosingTag` | `"{" "/" Identifier "}"` |
| `Interpolation` | `"{" "$" Whitespace? expression "}"` |
| `InlineAction` | `"{" "~" (Value \| CallValue) "}"` |
| `InlineCommand` | `"{" "@" name Whitespace Arguments "}"` (same name rules as §3.2) |

- Determine tag boundaries before parsing content. Scan from `{` to its matching `}`, counting nested `{}` and skipping quoted text and escapes. If no matching `}` exists, retain `{` as `Text` and report HS1010.
- Lowering / binding checks tag pairing and name existence. The CST records only the opening and closing tags themselves.
- Escapes retain their undecoded source text.

---

## 8. Trivia ownership

This section determines where comments, blank lines, and whitespace belong in the tree. The editor relies on it to preserve comments in card mode, and the formatter uses it for stable output.

### 8.1 Inline whitespace and comments

- Indentation is the first token of its line node.
- Inline whitespace is a `Whitespace` token between adjacent siblings, owned by the smallest node containing both sides (I6).
- A trailing comment belongs to its line node, after content and modifiers and before `Newline`.
- The BOM is the first child of `SourceFile`.

### 8.2 Code lines, comment lines, and blank lines

Physical lines fall into three categories: **code lines** (all lines other than comments and blanks), **comment lines**, and **blank lines**. Only code lines determine block structure:

1. Code lines follow the indentation stack. Deeper indentation opens a block on the preceding code line. Dedenting pops the stack. If the target column is absent from the stack, recover to the nearest shallower level and report HS1003.
2. Comment and blank lines **never** open blocks, pop the stack, or report indentation errors (HS1003 / HS1004). Neither counts as the preceding code line.
3. Let *N* be the first code line after the comment, or end of file at column 0 if none follows:
   - If *N* would open a new block on the preceding code line, **open that block early** and place the comment inside it.
   - Otherwise place the comment at the **deepest stacked level whose column does not exceed the comment's column**, but no shallower than the level that will receive *N* (otherwise *N* would print before the comment, violating losslessness).
   - Within a run of trivia lines, a later comment cannot land deeper than its predecessor (otherwise it would print first). For example, if a block is followed by comments in columns 0 and 4, both land at the column 0 level.
4. Place each blank line with the next nonblank line, whether comment or code. Trailing blank lines at end of file remain at the current section level.

Example:

```
@choice
    - Trust
        $ a += 1
    // Comment between options   → @choice's Block (column 4)
  // Comment in column 2       → still @choice's Block: the next @on is inside it
    @on timeout
        -> x
    // End-of-block comment      → @choice's Block
-> y

@if x
// Commented-out first line  → @if's Block (opened early)
    -> a
```

### 8.3 Leading section trivia

When opening a section (`#` / `##`), move the run of section-level comment lines **immediately adjacent** to the label (as assigned by §8.2 regardless of column), together with the blank lines before them, into the new section before `LabelLine`. If blank lines separate the comments from the label, move only the blank lines. Ownership depends solely on level, so reindenting by level during formatting preserves ownership (§10.3).

```
@end
                             → Leading trivia of GlobalSection(walk_home)
// On the way home           → Leading trivia of GlobalSection(walk_home)
# walk_home
```

---

## 9. Diagnostics

The parser reports only syntax diagnostics (HS1001–HS1014). Codes and English messages are centralized in [src/diagnostics.ts](src/diagnostics.ts). Each code appears at most once per physical line. Failed speculative parsing retracts all diagnostics from the attempt. Diagnostics with `fix` (full-width symbols and indentation characters) supply a replacement directly applicable to the source.

| Code | Meaning |
|---|---|
| HS1001 | Full-width symbol `＠ ＄ ＃ －` at start of line (with fix) |
| HS1002 | Tab or U+3000 in indentation (with fix) |
| HS1003 | Dedent to a nonexistent level or indentation width differs from the inferred width |
| HS1004 | Indented line has no owner that can contain a block |
| HS1005 | Indented label |
| HS1006 | Raw text block lacks a closing fence |
| HS1007 | Raw text block outside a command body |
| HS1008 | Missing required name, value, operand, or delimiter |
| HS1009 | Unclosed string |
| HS1010 | Unclosed inline tag |
| HS1011 | Unparseable trailing content or single-quoted string |
| HS1012 | Nesting exceeds 128 levels |
| HS1013 | Local label without a preceding global label |
| HS1014 | `??` mixed with logical operators without parentheses |

### 9.1 Function effect diagnostics

| Code | Meaning | Location |
|---|---|---|
| HS2145 | Function schema `effect` is outside `read`, `random`, and `write` | `registry.problems`, with plugin name and no source range |
| HS2218 | `write` function outside the outermost call of a targetless call statement | Call expression |
| HS2146 | Parameter default is not a JSON value | `registry.problems`, with plugin name and no source range |
| HS2147 | Command waits/foreground/yieldable is not boolean | `registry.problems`, with plugin name and no source range |
| HS2148 | Plugin function shares a name with a built-in. Registration is skipped. | `registry.problems`, with plugin name and no source range |
| HS2220 | Text expression calls a `random` or `write` function | Call expression |
| HS2219 | Reactive expression calls a `random` or `write` function | Call expression |

All these errors prevent `program` generation. Write calls in reactive positions report HS2219 and those in text positions report HS2220, without a duplicate HS2218.

---

## 10. Formatter

```ts
import { format } from '@hoshigraph/script'

const { text, diagnostics } = format(source)   // Pure function. Takes no plugins, schemas, or configuration.
format(text).text === text                     // Idempotent
```

The formatter must satisfy the following rules.

### 10.1 Invariants

| # | Rules |
|---|---|
| F1 | **Whitespace changes only**: compared with the input after the F3 fixes, only `Whitespace`, `Newline`, and `Bom` tokens, `BlankLine` lines, and the leading spaces of `RawText` may differ. Every other token retains its kind and text. |
| F2 | **Stable structure**: reparsing the output produces the same **structural fingerprint** as the input after the F3 fixes. The fingerprint is the tree without `Whitespace` / `Newline` / `Bom` tokens and `BlankLine` nodes. For `RawText`, it uses the content relative to the opening fence column (the same dedent rule as lowering). The implementation checks this every time. A mismatch returns the original text with an HS4001 error without throwing. |
| F3 | **Two fixes**: first apply parser fixes for HS1001 (full-width line-start symbols) and HS1002 (indentation characters), then reparse and format. Apply no other fixes. |
| F4 | **Idempotent**: `format(format(x).text).text === format(x).text` holds even for input with syntax errors. |
| F5 | **Never throws** and is plugin-independent. `diagnostics` contains syntax diagnostics for the output text (indicating which lines were not formatted) plus a possible HS4001. |

### 10.2 Handling syntax errors

- **Lines with errors** (physical lines intersecting any error diagnostic's range) are preserved verbatim except for indentation, including trailing whitespace. An unclosed string consumes the rest of the line, so removing trailing spaces would change its contents.
- When **indentation errors** HS1003–HS1006 occur, preserve indentation throughout the file (F3 has already replaced tabs and full-width spaces with spaces). The block structure is uncertain and reindenting from the tree could change the author's intent.
- Format other lines normally. Only indentation determines block structure (§8.2), so a content error on one line does not affect ownership of other lines and per-line formatting is safe.

### 10.3 Indentation

- A line's **level** is the number of enclosing `Block` nodes (reindentation runs only without HS1004, so it never encounters `ErrorBlock`). Indent with `level × 4` spaces.
- A comment line takes the level of its owning block in the tree. The §8.2 rules ensure the comment remains in the same block after reindentation and reparsing.
- Blank lines have no indentation.
- In raw text blocks, indent fence lines by level and align the closing fence with the opening fence. Shift content lines by the same column delta Δ. When Δ < 0, nonblank content lines have at least |Δ| leading spaces (otherwise they would end the block). Preserve whitespace-only content lines verbatim. Leave the rest of every content line intact, including trailing whitespace. If any nonblank content line has fewer than |Δ| leading ASCII spaces, keep the entire raw text block and its fences at their original columns.

### 10.4 Blank lines and newlines

- Use `\n` for all newlines (including inside raw text blocks). Remove the BOM. End the file with exactly one newline, leaving an empty file empty.
- Remove blank lines at the start and end of the file and blank lines that are the first children of a block (§8.2 rule 4: blank lines belong with the next nonblank line).
- Keep at most two consecutive blank lines at the top level (level 0) and one inside a block. The formatter never inserts blank lines.

### 10.5 Inline whitespace

Rules are defined per node and apply to error-free lines. Each rule only replaces, inserts, or deletes `Whitespace` between two tokens.

| Position | Rule |
|---|---|
| End of line | Remove trailing `Whitespace` (a trailing comment consumes the rest of the line, so no whitespace follows it) |
| Before a trailing comment | Preserve spacing for alignment |
| After `$`, `->`, `-`, `#` / `##` | Exactly one space |
| `CommandLine` | One space between name and argument portion, between elements of `Arguments`, and between a preposition and its value in `PrepositionArgument` |
| `ModifierGroup` | One space before each group, none after `[` or before `]`, one between name and expression |
| `PropertyLine` | One space on either side of `=` when the directly enclosing command is `@state` / `@persistent`, otherwise none |
| `ForClause` | One space between components |
| `Assignment`, `BinaryExpression`, `ConditionalExpression` | One space on either side of the operator |
| `UnaryExpression` | One space after `not`. After `!` and `-`, normalize existing whitespace to one space without adding any where absent (removing it would turn `- 1` into the numeric literal `-1` and change the structure). |
| Delimiters: `ParenthesizedExpression`, `CallExpression`, `IndexExpression`, `ArrayExpression`, `CallValue`, `ListValue`, `ExpressionValue`, `ParameterList` | No whitespace after an opening or before a closing delimiter, or between a name and `(` |
| `ObjectExpression` | When nonempty, one space after `{` and before `}`. For `ObjectProperty`, no whitespace before `:` and one space after. An empty object is `{}`. |
| Commas (all lists) | No whitespace before a comma. Normalize existing whitespace after it to one space without adding any where absent. |
| `SpeakerPrefix` | `Attribute` touches the preceding component. One space before `DisplayName` and each `Action`, one after `as`, none before the colon. |
| After a speaker prefix | One space after `:`, none after `：`. No whitespace between the colon in `SpeakerBlock` and end of line. |
| `BlockPrefix` | One space between elements and one before the dialogue line |
| `InlineTag` / `Interpolation` / `InlineAction` / `InlineCommand` | No whitespace between `{` and tag components, after `=`, or after `$`. In `{@name arguments}`, use one space between name and arguments. Arguments follow the `Arguments` rules. |
| `Text`, the content of `StringValue`, `Comment`, `RawText` | Preserve verbatim |

---

## 11. Control flow checks and lint

After binding, the compiler runs two kinds of checks. Both produce only diagnostics and leave the CST, AST, and IR intact:

| Layer | Codes | Input | When it runs | Severity |
|---|---|---|---|---|
| Control flow checks (language rules) | HS24xx | IR + schema | When earlier stages have no errors | Fixed, cannot be disabled |
| Lint (heuristics) | HS41xx | CST / AST rules: CST, AST, registry. Program rules: IR and control flow facts | CST / AST rules always run. Program rules run alongside control flow checks. | Defaults are in the severity table in `diagnostics.ts`. `CompileInput.lint` can override or disable them. |

Both kinds count toward error detection. A lint diagnostic promoted to `error` prevents program and lock file generation just like other errors. In M1, plugins cannot supply lint rules and there are no inline suppression comments.

### 11.1 Control flow declarations

A command schema's `flow` declares whether control can reach the next statement after the command executes. Core commands use the same field (`bind/builtins.ts`). The check has no command-name special cases.

| `flow` | Can continue when | Examples |
|---|---|---|
| `next` (default) | Always | `@show`, `@call`, `@for`, `@timer`, `@debate` |
| `never` | Never | `@jump`, `@end`, `@break`, `@continue`, `@resolve` |
| `body` | The body can reach its end | `@parallel`, `@nvl` |
| `select` | There is no unconditional arm, or some arm can reach its end | `@if`, `@match`, `@choice` |
| `resolve` | The body, a list item, or a handler contains a `@resolve` targeting this command | `@room` |

- Each element of `branches`, `items`, and `handlers` is a **branch arm**. An **unconditional** arm is a conditionless branch (`@else`), or a list item without `[if]` whose label is text (`items.label: 'text'`) or the wildcard `*`. A value-labeled item (`- "lent"` in `@match`) is itself conditional. Handlers are always conditional.
- A statement sequence **can reach its end** if and only if every statement can continue.
- The target of `@resolve` matches the binding check for HS2125: the nearest plugin-provided block command.
- `flow` is conservative. An undeclared value defaults to `next`. If a plugin's block can exit only by jumping and the plugin omits `resolve`, placing that block at the end of a section produces a false fallthrough diagnostic.

### 11.2 When a section can execute

Only **static** targets (`{ ref: 'label' }`) contribute edges. Dynamic targets (`$(…)`) contribute none, so both sets contain only provable cases and dynamic targets do not cause false positives.

- **Outside a call** (NC): the entry section (`CompileInput.entry`, with no compiler default and no entry root when omitted or nonexistent. The project configuration owns the default `start`, passed by the CLI from `hoshi.config.ts`), every `-> x [reset]` target, and the closure of sections reached from NC sections by `->` without `[reset]`. Jumps anywhere in a section count, including bodies, list items, branches, and handlers.
- **Inside a call** (MC): every `@call` target, `_title` (invoked by the host like `@call`), and sections reached from MC sections by `->` without `[reset]`.
- A section can belong to both sets.

### 11.3 Rules

| Code | Rule | Range | Fix |
|---|---|---|---|
| HS2401 | Section belongs to NC and its body can reach its end | Last statement of the body, or the label line for an empty body | None |
| HS2402 | Code reachable from `_title` through static calls and jumps contains `@end`, `[reset]`, or assignment to a persistent variable (including member or indexed writes) | Offending statement | None |
| HS4101 | Prepending `@` to the content of a `TextLine` without a speaker prefix makes it parse in isolation as a `CommandLine` without syntax diagnostics. Its name uniquely identifies a registered command, and its arguments and modifiers bind to that schema without diagnostics (ignoring position and body). | Text content | Insert `@` before the content |
| HS4102 | A `BlockLine` in a speaker block lacks a `BlockPrefix`, and parsing its content in isolation gives a first statement other than `TextLine` / `EscapedLine` (a command, `$`, `->`, list item, or label) | Text content | None (the author may want to move it outside the block or use `\` to keep it as dialogue) |
| HS4103 | Section L belongs to MC. A static `->` in L without `[reset]` targets T outside L's global section, and T belongs to NC. | Jump statement | None |
| HS4104 | An element produced by syntax error recovery (`Error` node or `Unknown` token) contains full-width punctuation: U+FF01–U+FF5E, `“` `”`, `、`, or U+3000 | One per physical line, spanning the first through last such character | Replace only those characters: subtract 0xFEE0 from U+FF01–U+FF5E, map `“` `”` to `"`, `、` to `,`, and U+3000 to a space |
| HS4105 | A non-background node exceeds the safe area in a headless run, layout, or screenshot | Current park, reported once while the node's bounding box stays unchanged | None |

- HS4101 and HS4102 use the parser itself to classify a line parsed in isolation. HS4101 reuses argument binding from the binding stage. Neither requires separate line-start or argument matching rules.
- HS4103 reports only when T also executes outside a call: the author likely expects `->` to leave the call, but T actually returns to the caller when it ends. Helper sections used only within calls do not trigger it.

---

## 12. Directory

```
src/
├─ syntax/        Green / red trees, SyntaxKind, print / debugDump, LineIndex
├─ parser/        scanner (physical lines) → block (indentation stack and sections) → line (line classification)
│                 → prefixes / values / expression / inline (inline syntax)
├─ ast/ lower/    Lowering: CST → AST
├─ bind/          Binding: AST + schema → IR
├─ ir/            IR types, execution signatures, text partitioning, source maps
├─ lock/          .hoshi.lock and line ID migration
├─ format/        Formatter (§10)
├─ flow/          Control flow checks (§11.1–§11.2, HS24xx)
├─ lint/          Lint rules and runner (§11.3, HS41xx)
├─ diagnostics.ts All diagnostic codes, messages, and severities
└─ __snapshots__/ CST snapshots of stress-test samples (fixtures read sample projects from the project package's `src/__fixtures__/projects/`)
```

```hoshi
@state
    trust = 0
    player = "Yu"

# start                                // global label, unique in the project
@scene bg/station with fade(1s)
// Plain text is narration; each text line is one click.
The last train has not come yet.
@show mio.smile at center               // .smile and .shy are attributes from characters/mio.yaml
mio: Are you waiting for this train too?
mio.shy ~nod: I think I have seen you before, {$player}.
@choice timeout=6s
    - Nod
        $ trust += 1
    - Say nothing [if trust > 0]
    @on timeout
        -> .silence
-> farewell

## silence                             // local label: .silence here, start.silence elsewhere
mio: ...
-> farewell

# farewell
@end good
```

- Indent blocks with 4 spaces. A line starting with `//` is a comment, and so is `// …` after a command, label, jump or `- item`. On a narration or dialogue line, `//` is part of the text. Escape a leading symbol in text with `\` (`\@`, `\//`).
- Dialogue (std-vn): `speaker(.attr)* (as "Name")? (~motion)*: text`. `"Stranger": text` is a one-off speaker. An unknown name before `:` makes the whole line narration (info HS2302), so check speaker names. Attributes in the same group replace each other and persist; motions play once. A speaker block is `mio:` followed by indented lines, each one line of dialogue that may start with `.attr` or `~motion`.
- Text tags: `{$expr}` interpolation, `{w}` wait for click, `{w=0.5}` pause, `{speed=0.5}`, `{br}`, paired `{b}` `{i}` `{u}` `{s}` `{color=#f9a}` `{size=1.2}` `{ruby=reading}base{/ruby}`, close with `{/name}`, `{{` `}}` for literal braces. `{~motion}` plays a speaker motion at that point. `{@command …}` works only for commands marked inline; neither changes state.
- Commands: `@name positional… prep value… key=value flag [modifiers]`. Prepositions are `at with to on as from in`. Values: `bg/park`, `mio.smile`, `1.5`, `500ms`, `#1d2433`, `"text {$x}"`, `fade(1s)`, `key=[a, b]`. A bare word is a name, not a variable: `@call report(score)` passes the text `"score"`; pass state with `$(score)`. A trailing `[…]` is always a modifier group, so put lists in `key=[…]`. Whether an argument updates live when state changes, which modifiers, `key=value` property lines, `- item` lines and `as result` a command accepts all come from its schema: check `hoshi docs <command>`.
- Modifiers: `[if expr]` (shown or active only when true), `[once]` (fires once per play), `[reset]` (on `->`: clear the call stack), `[interrupt]` (on `@on`: cut in immediately).
- Labels: `# name`, `# name(param)`, `## local`. Jump with `-> name`, call with `@call name(args)` or `@call $(expr)`, end with `@end` or `@end ending_name`. A label never falls through to the next one: outside a call it must leave with `->` or `@end`; a called label returns at its end.
- State: declare under `@state` (saved per play) or `@persistent` (shared across plays, e.g. endings). Change with `$ trust += 1`, `$ endings[id] = true`, or `$ give("key")` for a write function. `@data visitors from "visitors.yaml"` loads a read-only table from `data/`.
- Control flow: `@if` / `@elif` / `@else`; `@match value` with `- "a"` clauses and `- *` fallback; `@for item in list` with `@break` / `@continue`. `@parallel` overlaps the effects of its children (transitions, moves) instead of waiting for each; anything that waits for the player still runs in order. `@wait` waits for running effects, `@wait 0.5s` pauses. `@on event args` handles an event inside a block that declares it. `@when` is not available yet.
- Expressions: JSON values only; `+ - * / %`, comparisons, `== !=` (structural), `! && || ??`, `and or not`, `?:`, `x in c`, `a.b`, `a[i]`. Only registered functions can be called. Built-in read functions: `len min max floor ceil round clamp range includes seed`. Built-in random functions (seeded, replay-safe): `random randint pick shuffle sample weighted`. Text, `[if …]` guards and live-updating arguments may call read functions only: store a random result with `$ x = pick(list)` first.

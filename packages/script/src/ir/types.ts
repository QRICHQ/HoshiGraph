/** Runtime IR contract from docs/03 §2. */
export type JsonValue =
  | null
  | boolean
  | number
  | string
  | JsonValue[]
  | { [key: string]: JsonValue }

export interface IRProgram {
  version: 1
  renames: { from: string; to: string }[]
  files: string[] // Project-relative paths, sorted; SrcRef.f indexes this array.
  labels: Record<string, IRLabel> // Qualified label names.
  state: Record<string, JsonValue> // @state constant defaults.
  persistent: Record<string, JsonValue> // @persistent constant defaults.
  data: Record<string, string> // @data names to file paths.
  plugins: Record<string, string> // Used plugin ids to versions.
}

export interface IRLabel {
  name: string // Qualified name.
  params: string[]
  body: IRNode[]
  src: SrcRef
}

export interface IRNode {
  id: string // Stable statement identity.
  sig: string // Execution signature; C5.1.
  op: string // Qualified operation.
  args: Record<string, IRValue> // Explicit arguments, including properties; runtime supplies defaults.
  mods?: IRModifier[] // [if …] [once] [reset] [interrupt]
  wait?: boolean // wait / nowait override.
  result?: string // Local result binding.
  body?: IRNode[] // Script body.
  items?: IRItem[] // List items.
  branches?: IRBranch[] // One branch per if / elif / else.
  handlers?: IRHandler[] // Event handlers.
  raw?: string // Raw text dedented to the fence column.
  src: SrcRef
}

export interface IRModifier {
  name: string
  arg?: IRExpr
}
export interface IRItem {
  id: string
  label: IRValue
  mods?: IRModifier[]
  body: IRNode[]
  src: SrcRef
}
export interface IRBranch {
  id: string
  cond?: IRExpr
  body: IRNode[]
  src: SrcRef
} // No condition denotes else.
export interface IRHandler {
  id: string
  event: string
  args: IRValue[]
  mods?: IRModifier[]
  body: IRNode[]
  src: SrcRef
}

export type IRValue =
  | { lit: JsonValue } // Durations are integer ms; colors are lowercase #rrggbb.
  | { expr: IRExpr; reactive?: true } // Only reactive schema arguments subscribe.
  | { ref: 'label'; name: string } // Qualified label name.
  | { ref: 'character'; name: string; attrs?: string[] }
  | { ref: 'asset' | 'play' | 'screen'; name: string }
  | { call: string; args: IRValue[] } // Call-shaped values, such as fade(1s) or rect(...).
  | { list: IRValue[] }
  | { text: IRTextRun[] } // Text with interpolation and tags.
  | { wildcard: true } // Event or match wildcard.

export type IRTextRun =
  | { text: string } // Escapes decoded.
  | { expr: IRExpr } // {$…}
  | { tag: string; arg?: IRValue } // {w=0.5}, {b}
  | { close: string } // {/b}
  | { motion: string; args?: IRValue[] } // {~nod}
  | { command: { op: string; args: Record<string, IRValue>; wait?: boolean } } // {@flash red 0.1s}

export type IRExpr =
  // No source positions; word operators are normalized.
  | { lit: JsonValue }
  | { var: string; scope: 'state' | 'persistent' | 'data' | 'local' }
  | { member: IRExpr; name: string }
  | { index: IRExpr; at: IRExpr }
  | { call: string; args: IRExpr[] } // Registered functions only.
  | { unary: '!' | '-'; arg: IRExpr }
  | { binary: string; left: IRExpr; right: IRExpr }
  | { cond: IRExpr; then: IRExpr; else: IRExpr }
  | { array: IRExpr[] }
  | { object: [string, IRExpr][] }

export interface SrcRef {
  f: number
  s: number
  e: number
} // File index and UTF-16 header range, excluding indentation, comments, and blocks.

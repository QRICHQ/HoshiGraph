/** Binding emits IR directly; contexts are lexical state, never another tree. */
import type { AstCommand, AstFile, AstItem, AstLabel } from '../ast/types'
import { type CompileDiagnostic, CompileDiagnostics } from '../diagnostics'
import { type SignatureSlot, signature } from '../ir/signature'
import { textArguments, textItem, textMetadata } from '../ir/text'
import type { IRBranch, IRHandler, IRItem, IRNode, IRProgram, SrcRef } from '../ir/types'
import type { Subject } from '../lock/subject'
import { child, headerRange, nameSyntax, tokens } from '../syntax/navigation'
import type { SyntaxNode } from '../syntax/red'
import { bindArguments } from './arguments'
import { coreCommands } from './builtins'
import { type BindingContext, type GlobalScope, placement, report, resolveCommand } from './context'
import { bindLabelCommand } from './labels'
import { modifiers } from './modifiers'
import type { BindEnvironment, CommandSchema } from './registry'
import { assignmentTarget, constant, declareLocal, expression } from './scope'
import { speakerArguments } from './speaker'
import { coerce, literalString, matchLabel } from './values'

interface Context extends BindingContext {
  label: string
  f: number
  slots: SignatureSlot[]
}
class Binder {
  readonly diagnostics = new CompileDiagnostics()
  readonly globals = new Map<string, GlobalScope>()
  readonly labels = new Map<string, AstLabel>()
  readonly used = new Map<string, string>()
  readonly subjects: Subject[] = []
  readonly program: IRProgram
  constructor(
    readonly files: AstFile[],
    readonly env: BindEnvironment,
  ) {
    this.program = {
      version: 1,
      files: files.map((file) => file.path),
      labels: Object.create(null),
      state: Object.create(null),
      persistent: Object.create(null),
      data: Object.create(null),
      plugins: {},
    }
  }
  context(file: AstFile, f: number, label?: AstLabel): Context {
    return {
      env: this.env,
      diagnostics: this.diagnostics,
      file: file.path,
      f,
      global: label?.global ?? '',
      label: label?.name ?? '',
      globals: this.globals,
      labels: this.labels,
      locals: new Set(),
      slots: [],
      loops: 0,
      pluginDepth: 0,
      use: (plugin) => {
        const version = this.env.registry.plugins.get(plugin)
        if (version !== undefined) this.used.set(plugin, version)
      },
    }
  }
  src(syntax: SyntaxNode, ctx: Context): SrcRef {
    const { start, end } = headerRange(syntax)
    return { f: ctx.f, s: start, e: end }
  }
  subject(
    target: IRNode | IRItem | IRBranch | IRHandler,
    kind: Subject['kind'],
    ctx: Context,
    names: ReadonlySet<string> = new Set(),
  ): void {
    this.subjects.push({
      kind,
      file: ctx.file,
      label: ctx.label,
      ...('op' in target ? { op: target.op } : {}),
      sig: 'op' in target ? target.sig : signature(target, names, ctx.slots),
      ...textMetadata(
        'op' in target ? target.args : 'label' in target ? { label: target.label } : {},
        names,
      ),
      src: target.src,
      target,
    })
  }
  slot(ctx: Context, op: string, slot: SignatureSlot['slot']): Context {
    return {
      ...ctx,
      locals: new Set(ctx.locals),
      parent: op,
      slots: [...ctx.slots, { op, slot }],
      pluginDepth: ctx.pluginDepth + (op.startsWith('core.') ? 0 : 1),
    }
  }
  collect(): void {
    for (const [f, file] of this.files.entries()) {
      const ctx = this.context(file, f)
      for (const label of file.labels) {
        if (this.labels.has(label.name))
          report(ctx, nameSyntax(label.syntax), 'HS2201', { name: label.name })
        else this.labels.set(label.name, label)
      }
      for (const declaration of file.declarations) {
        const scope = declaration.name as GlobalScope
        const names =
          scope === 'data'
            ? declaration.args
                .filter((a) => a.form === 'positional' || (a.form === 'named' && a.name === 'name'))
                .slice(0, 1)
                .map((a) => ({
                  name: a.value.kind === 'identifier' ? a.value.name : '',
                  syntax: a.value.syntax,
                }))
            : declaration.args
                .filter((a) => a.form === 'property')
                .map((a) => ({ name: a.name ?? '', syntax: a.syntax }))
        for (const entry of names) {
          if (!entry.name || /[./]/.test(entry.name)) {
            report(ctx, entry.syntax, 'HS2129', {})
            continue
          }
          if (this.globals.has(entry.name))
            report(ctx, nameSyntax(entry.syntax), 'HS2201', { name: entry.name })
          else this.globals.set(entry.name, scope)
        }
      }
    }
  }
  declarations(file: AstFile, ctx: Context): void {
    for (const command of file.declarations) {
      if (command.modifiers.length) modifiers(command.modifiers, [], ctx)
      if (command.body.length || command.items.length || command.raw.length)
        report(ctx, command.syntax, 'HS2106', { name: command.name })
      if (command.name === 'data') {
        const args = bindArguments(
          command,
          command.args,
          coreCommands.data ?? {},
          'core.data',
          ctx,
        ).args
        const name = literalString(args.name)
        const path = literalString(args.file)
        if (name && path !== undefined) this.program.data[name] = path
        for (const arg of command.args)
          if (arg.value.kind === 'expression') report(ctx, arg.value.syntax, 'HS2131', {})
      } else {
        const target = command.name === 'state' ? this.program.state : this.program.persistent
        for (const arg of command.args) {
          if (arg.form !== 'property' || !arg.name || arg.value.kind !== 'expression') {
            report(ctx, arg.syntax, 'HS2130', {})
            continue
          }
          const value = constant(arg.value.expression, ctx)
          if (value !== undefined) target[arg.name] = value
        }
      }
    }
  }
  /** One lexical walk for all executable slots; item and handler paths remain distinct. */
  sequence(
    commands: AstCommand[],
    ctx: Context,
    items: AstItem[] = [],
    owner?: { op: string; schema: CommandSchema; ctx: Context },
  ): { body: IRNode[]; items: IRItem[]; handlers: IRHandler[] } {
    const local = { ...ctx, locals: new Set(ctx.locals) }
    const result: { body: IRNode[]; items: IRItem[]; handlers: IRHandler[] } = {
      body: [],
      items: [],
      handlers: [],
    }
    const entries = [
      ...commands.map((value, index) => ({ kind: 'command' as const, value, index })),
      ...items.map((value, index) => ({ kind: 'item' as const, value, index })),
    ].sort((a, b) => a.value.syntax.offset - b.value.syntax.offset)
    for (const entry of entries) {
      const visible = owner ? { ...owner.ctx, locals: local.locals, loops: local.loops } : local
      if (entry.kind === 'item') {
        if (owner) {
          const item = this.item(
            entry.value,
            entry.index,
            items.length,
            owner.op,
            owner.schema,
            visible,
          )
          if (item) result.items.push(item)
        }
        continue
      }
      const command = entry.value
      if (command.name === 'on' && owner) {
        const event = command.args[0]?.value
        const eventName = event?.kind === 'identifier' ? event.name : ''
        const handlerCtx = this.slot(visible, owner.op, `handler:${eventName}`)
        const handler = this.handler(command, owner.op, owner.schema, handlerCtx)
        if (handler) result.handlers.push(handler)
        continue
      }
      const node = this.node(command, local)
      if (!node) continue
      result.body.push(node)
      if (node.result) {
        const binding = command.args.find((arg) => arg.form === 'preposition' && arg.name === 'as')
        declareLocal(local, node.result, binding?.value.syntax ?? command.syntax)
      }
    }
    return result
  }
  handler(
    command: AstCommand,
    owner: string,
    schema: CommandSchema,
    ctx: Context,
  ): IRHandler | undefined {
    if (!schema.events) {
      report(ctx, nameSyntax(command.syntax), 'HS2123', {})
      return undefined
    }
    const args = command.args.filter((arg) => arg.form === 'positional')
    const event = args[0]?.value
    const name = event?.kind === 'identifier' ? event.name : ''
    const eventSchema = Object.hasOwn(schema.events ?? {}, name) ? schema.events?.[name] : undefined
    if (!eventSchema) {
      report(ctx, event?.syntax ?? nameSyntax(command.syntax), 'HS2108', { name, owner })
      return undefined
    }
    if (args.length !== command.args.length || args.length - 1 !== (eventSchema.args?.length ?? 0))
      report(ctx, command.syntax, 'HS2122', { name, expected: eventSchema.args?.length ?? 0 })
    const values = args
      .slice(1)
      .map((arg, i) => coerce(arg.value, eventSchema.args?.[i] ?? { type: 'any' }, ctx))
    const mods = modifiers(
      command.modifiers,
      [...new Set(['if', 'once', 'interrupt', ...(eventSchema.modifiers ?? [])])],
      ctx,
    )
    if (command.items.length)
      report(ctx, command.items[0]?.syntax ?? command.syntax, 'HS2120', { name: command.name })
    if (command.raw.length)
      report(ctx, command.raw[0]?.syntax ?? command.syntax, 'HS2119', { name: command.name })
    const handler: IRHandler = {
      id: '',
      event: name,
      args: values,
      ...(mods.length ? { mods } : {}),
      body: this.sequence(command.body, { ...ctx, parent: 'core.on' }).body,
      src: this.src(command.syntax, ctx),
    }
    this.subject(handler, 'handler', ctx)
    return handler
  }
  node(command: AstCommand, ctx: Context): IRNode | undefined {
    const resolved = resolveCommand(ctx, command.name, nameSyntax(command.syntax))
    if (!resolved) return undefined
    const { op, schema } = resolved
    if (op === 'core.on') {
      report(ctx, nameSyntax(command.syntax), 'HS2123', {})
      return undefined
    }
    placement(command, op, schema, ctx)
    const bound =
      op === 'core.call' || op === 'core.jump'
        ? bindLabelCommand(command, schema, op, ctx)
        : bindArguments(command, speakerArguments(command, ctx), schema, op, ctx)
    const mods = modifiers(command.modifiers, schema.modifiers, ctx)
    const node: IRNode = {
      id: '',
      sig: '',
      op,
      args: bound.args,
      ...(mods.length ? { mods } : {}),
      ...(bound.wait !== undefined ? { wait: bound.wait } : {}),
      ...(bound.result !== undefined ? { result: bound.result } : {}),
      src: this.src(command.syntax, ctx),
    }
    const special = command.special
    if (special?.kind === 'set') {
      if (special.target) node.args.target = { expr: assignmentTarget(special.target, ctx) }
      if (special.operator) node.args.operator = { lit: special.operator }
      node.args.value = { expr: expression(special.value, ctx) }
    } else if (special?.kind === 'condition' && op === 'core.match')
      node.args.value = { expr: expression(special.condition, ctx) }
    let bodyCtx = this.slot(ctx, op, 'body')
    if (special?.kind === 'for') {
      node.args.variable = { lit: special.variable }
      node.args.iterable = { expr: expression(special.iterable, ctx) }
      declareLocal(bodyCtx, special.variable, nameSyntax(special.syntax))
      bodyCtx = { ...bodyCtx, loops: ctx.loops + 1 }
    }
    const kind = schema.body ?? 'none'
    const content = command.body.length + command.items.length + command.raw.length
    if (kind === 'none' && content) report(ctx, command.syntax, 'HS2106', { name: op })
    if (kind === 'raw') {
      if (command.raw.length !== 1 || command.body.length || command.items.length)
        report(ctx, command.syntax, 'HS2118', {})
      if (command.raw[0]) node.raw = command.raw[0].text
    } else if (command.raw.length)
      report(ctx, command.raw[0]?.syntax ?? command.syntax, 'HS2119', { name: op })
    if (kind === 'clauses')
      for (const nested of command.body)
        if (nested.origin !== 'command') report(ctx, nested.syntax, 'HS2121', {})
    if (op === 'core.if') {
      node.branches = [command, ...command.branches].map((branch, i) => {
        const branchCtx = this.slot(ctx, op, 'branch')
        const cond =
          branch.special?.kind === 'condition'
            ? expression(branch.special.condition, ctx)
            : undefined
        if (i > 0) {
          bindArguments(branch, branch.args, {}, `core.${branch.name}`, ctx)
          modifiers(branch.modifiers, [], ctx)
          if (branch.items.length)
            report(ctx, branch.items[0]?.syntax ?? branch.syntax, 'HS2120', { name: branch.name })
          if (branch.raw.length)
            report(ctx, branch.raw[0]?.syntax ?? branch.syntax, 'HS2119', { name: branch.name })
        }
        const target: IRBranch = {
          id: '',
          ...(cond ? { cond } : {}),
          body: this.sequence(branch.body, branchCtx).body,
          src: this.src(branch.syntax, ctx),
        }
        this.subject(target, 'branch', branchCtx)
        return target
      })
    } else if (kind === 'script' || kind === 'clauses') {
      const sequence = this.sequence(command.body, bodyCtx, command.items, { op, schema, ctx })
      if (sequence.body.length || kind === 'script') node.body = sequence.body
      if (sequence.handlers.length) node.handlers = sequence.handlers
      if (sequence.items.length) node.items = sequence.items
    }
    if (command.items.length && !schema.items)
      report(ctx, command.items[0]?.syntax ?? command.syntax, 'HS2120', { name: op })
    node.args = Object.fromEntries(
      Object.entries(node.args).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)),
    )
    node.sig = signature(node, textArguments(schema), ctx.slots)
    this.subject(node, 'node', ctx, textArguments(schema))
    return node
  }
  item(
    item: AstItem,
    index: number,
    count: number,
    op: string,
    schema: CommandSchema,
    ctx: Context,
  ): IRItem | undefined {
    if (!schema.items) return undefined
    const itemCtx = this.slot(ctx, op, 'item')
    const label = textItem(schema)
      ? coerce(item.label, { type: 'text' }, ctx)
      : matchLabel(item.label, ctx)
    if ('wildcard' in label && index !== count - 1) report(ctx, item.label.syntax, 'HS2133', {})
    const mods = modifiers(item.modifiers, schema.items.modifiers, ctx)
    const target: IRItem = {
      id: '',
      label,
      ...(mods.length ? { mods } : {}),
      body: this.sequence(item.body, itemCtx).body,
      src: this.src(item.syntax, ctx),
    }
    this.subject(target, 'item', itemCtx, new Set(textItem(schema) ? ['label'] : []))
    return target
  }
  run(): { program: IRProgram; subjects: Subject[]; diagnostics: CompileDiagnostic[] } {
    this.collect()
    for (const [f, file] of this.files.entries()) {
      this.declarations(file, this.context(file, f))
      for (const label of file.labels) {
        if (this.labels.get(label.name) !== label) continue
        const ctx = this.context(file, f, label)
        const params = child(label.syntax, 'ParameterList')
        for (const [i, name] of label.params.entries())
          declareLocal(
            ctx,
            name,
            params ? (tokens(params, 'Identifier')[i] ?? params) : label.syntax,
          )
        this.program.labels[label.name] = {
          name: label.name,
          params: label.params,
          body: this.sequence(label.body, ctx).body,
          src: this.src(label.syntax, ctx),
        }
      }
    }
    this.program.plugins = Object.fromEntries(
      [...this.used].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)),
    )
    return { program: this.program, subjects: this.subjects, diagnostics: this.diagnostics.items }
  }
}

/** Internal entry point retaining migration subjects outside the IR. */
export function bind(
  files: AstFile[],
  env: BindEnvironment,
): { program: IRProgram; subjects: Subject[]; diagnostics: CompileDiagnostic[] } {
  return new Binder(
    [...files].sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0)),
    env,
  ).run()
}

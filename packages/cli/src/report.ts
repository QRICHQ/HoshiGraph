/** Diagnostic positions, JSON and human rendering shared by every command. */
import path from 'node:path'
import { styleText } from 'node:util'
import { loadProject, type Project, readSource } from '@hoshigraph/project'
import { type DiagnosticFix, LineIndex, type TextRange } from '@hoshigraph/script'
import type { IO } from './io'

/** The common shape of project, compile, format and registry diagnostics. */
export interface AnyDiagnostic {
  readonly code: string
  readonly severity: 'error' | 'warning' | 'info'
  readonly message: string
  readonly file?: string
  readonly range?: TextRange
  readonly fix?: DiagnosticFix
}
/** One-based lines; one-based columns in UTF-16 code units, matching LSP. */
export interface Span {
  line: number
  col: number
  endLine: number
  endCol: number
}
export interface JsonDiagnostic extends Partial<Span> {
  file?: string
  severity: AnyDiagnostic['severity']
  code: string
  message: string
  fix?: Span & { newText: string }
}

interface Source {
  text: string
  index: LineIndex
}

export class Report {
  readonly diagnostics: AnyDiagnostic[] = []
  private readonly seen = new Set<string>()
  private readonly sources = new Map<string, Promise<Source | undefined>>()

  constructor(
    private readonly io: IO,
    private readonly root?: string,
  ) {}

  get ok(): boolean {
    return !this.diagnostics.some((d) => d.severity === 'error')
  }
  /** Repeated stages (ids resolve rediscovers after every write) report a problem once. */
  add(diagnostics: readonly AnyDiagnostic[]): void {
    for (const d of diagnostics) {
      const key = JSON.stringify([d.code, d.file, d.range?.start, d.range?.end, d.message])
      if (this.seen.has(key)) continue
      this.seen.add(key)
      this.diagnostics.push(d)
    }
  }
  /** Register text already in memory so ranges map onto exactly the text that was diagnosed. */
  source(file: string, text: string): void {
    this.sources.set(file, Promise.resolve({ text, index: new LineIndex(text) }))
  }

  /** Read files about to be rewritten, so their diagnostics map onto the text that produced them. */
  async snapshot(files: readonly string[]): Promise<void> {
    for (const file of files) {
      this.sources.delete(file)
      await this.lookup(file)
    }
  }

  /** Root-relative files are shown relative to the working directory, where they are clickable. */
  display(file: string): string {
    return this.root ? path.relative(this.io.cwd, path.join(this.root, file)) || '.' : file
  }
  async position(file: string, offset: number): Promise<{ line: number; col: number } | undefined> {
    const source = await this.lookup(file)
    if (!source) return undefined
    const { line, character } = source.index.positionAt(offset)
    return { line: line + 1, col: character + 1 }
  }

  async json(): Promise<JsonDiagnostic[]> {
    return Promise.all(
      this.diagnostics.map(async (d) => {
        const source = d.file && d.range ? await this.lookup(d.file) : undefined
        const fix = source && d.fix ? span(source, d.fix.range) : undefined
        return {
          ...(d.file === undefined ? {} : { file: d.file }),
          ...(source && d.range ? span(source, d.range) : {}),
          severity: d.severity,
          code: d.code,
          message: d.message,
          ...(fix && d.fix ? { fix: { ...fix, newText: d.fix.newText } } : {}),
        }
      }),
    )
  }

  async human(): Promise<string> {
    const blocks = await Promise.all(this.diagnostics.map((d) => this.frame(d)))
    return blocks.map((block) => `${block}\n\n`).join('')
  }
  counts(): string {
    const count = (severity: AnyDiagnostic['severity']) =>
      this.diagnostics.filter((d) => d.severity === severity).length
    return [
      count('error') ? plural(count('error'), 'error') : '',
      count('warning') ? plural(count('warning'), 'warning') : '',
      count('info') ? `${count('info')} info` : '',
    ]
      .filter(Boolean)
      .join(', ')
  }
  paint(format: Parameters<typeof styleText>[0], text: string): string {
    return styleText(format, text, { stream: this.io.stdout })
  }

  private lookup(file: string): Promise<Source | undefined> {
    let source = this.sources.get(file)
    if (!source) {
      const root = this.root
      source = root
        ? readSource(root, file).then((read) =>
            read.text === undefined
              ? undefined
              : { text: read.text, index: new LineIndex(read.text) },
          )
        : Promise.resolve(undefined)
      this.sources.set(file, source)
    }
    return source
  }
  private async frame(d: AnyDiagnostic): Promise<string> {
    const color = d.severity === 'error' ? 'red' : d.severity === 'warning' ? 'yellow' : 'cyan'
    const header =
      this.paint(['bold', color], `${d.severity} ${d.code}`) + this.paint('bold', `: ${d.message}`)
    if (d.file === undefined) return header
    const source = d.range ? await this.lookup(d.file) : undefined
    if (!source || !d.range)
      return `${header}\n  ${this.paint('blue', '-->')} ${this.display(d.file)}`
    const { line, col, endLine, endCol } = span(source, d.range)
    const number = String(line)
    const pad = ' '.repeat(number.length)
    const bar = this.paint('blue', '|')
    const lineStart = source.index.starts[line - 1] ?? 0
    const text = source.text.slice(lineStart, source.index.starts[line] ?? source.text.length)
    const content = text.replace(/\r?\n$/, '')
    const before = content.slice(0, col - 1)
    const marked = content.slice(col - 1, endLine === line ? endCol - 1 : undefined)
    const underline = '^'.repeat(Math.max(1, width(marked)))
    return [
      header,
      `${pad} ${this.paint('blue', '-->')} ${this.display(d.file)}:${line}:${col}`,
      `${pad} ${bar}`,
      `${this.paint('blue', number)} ${bar} ${expand(content)}`,
      `${pad} ${bar} ${' '.repeat(width(before))}${this.paint(['bold', color], underline)}`,
    ].join('\n')
  }
}

function span(source: Source, range: TextRange): Span {
  const start = source.index.positionAt(range.start)
  const end = source.index.positionAt(range.end)
  return {
    line: start.line + 1,
    col: start.character + 1,
    endLine: end.line + 1,
    endCol: end.character + 1,
  }
}
export function plural(count: number, noun: string): string {
  return `${count} ${noun}${count === 1 ? '' : 's'}`
}

/** Tabs are invalid indentation (HS1002) but still have to line up under the caret. */
function expand(text: string): string {
  return text.replaceAll('\t', '    ')
}
const emoji = /\p{Emoji_Presentation}/u
const zeroWidth = /[\p{M}\u200b-\u200f\ufeff]/u
const wide =
  /[ᄀ-ᅟ⺀-〾ぁ-㏿㐀-䶿一-鿿ꀀ-꓏가-힣豈-﫿︰-﹏＀-｠￠-￦\u{1f300}-\u{1f64f}\u{1f900}-\u{1f9ff}\u{20000}-\u{3fffd}]/u
/** Terminal columns: East Asian wide characters and emoji take two; marks, ZWJ and BOM none. */
export function width(text: string): number {
  let columns = 0
  for (const char of expand(text))
    columns += zeroWidth.test(char) ? 0 : wide.test(char) || emoji.test(char) ? 2 : 1
  return columns
}

export function writeJson(io: IO, value: unknown): void {
  io.stdout.write(`${JSON.stringify(value)}\n`)
}

/** Both front ends consume the same output object. Render terminal text only for human CLI calls. */
export interface CommandResult {
  output: { ok: boolean; diagnostics: JsonDiagnostic[]; [key: string]: unknown }
  human(): Promise<string>
}
export async function printResult(io: IO, result: CommandResult, json?: boolean): Promise<number> {
  if (json) writeJson(io, result.output)
  else io.stdout.write(await result.human())
  return result.output.ok ? 0 : 1
}
export async function diagnosticsResult(report: Report): Promise<CommandResult> {
  return {
    output: { ok: report.ok, diagnostics: await report.json() },
    human: () => report.human(),
  }
}

export async function loadProjectReport(io: IO): Promise<{ project?: Project; report: Report }> {
  const { project, location, diagnostics } = await loadProject(io.cwd)
  const report = new Report(io, location?.root)
  report.add(diagnostics)
  return { project, report }
}

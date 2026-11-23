/** The four panel tabs (D177): location, variables, label jumps and state presets. */
import type { ExecutionWhere, JsonObject, JsonValue, RandomState } from '@hoshigraph/core'
import type { DebugSession, ProgramOutline } from '@hoshigraph/runtime'
import { type ReactNode, useMemo, useState } from 'react'
import { failure, mainLocation, openInEditor, position } from './client'
import { formatValue, kindOf, PRESET_NAME, parseValue, type ValueKind } from './values'

export type Outline = ProgramOutline
export interface Snapshot {
  vars: JsonObject
  slices: JsonObject
  persistent: JsonObject
  rng: RandomState
}
export type Call = DebugSession['call']

function Source({
  root,
  at,
}: {
  root: string
  at: { file: string; line: number; col: number }
}): ReactNode {
  return (
    <button
      type="button"
      className="link mono src"
      title="在编辑器中打开"
      onClick={() => openInEditor(root, at)}
    >
      {position(at)}
    </button>
  )
}

export function WherePanel({
  where,
  root,
}: {
  where: ExecutionWhere | null
  root: string
}): ReactNode {
  if (!where) return <div className="empty">游戏尚未开始（标题画面没有游戏 VM）。</div>
  const main = where.fibers.find((fiber) => fiber.kind === 'main')
  const others = where.fibers.filter((fiber) => fiber !== main)
  const here = mainLocation(where)
  return (
    <>
      <div className="section">主执行流 · 调用栈（由内向外）</div>
      {main && main.frames.length > 0 ? (
        <div className="list">
          {[...main.frames].reverse().map((frame, index) => {
            const act = frame.path.at(-1)
            const at = act?.source ?? frame.source
            return (
              <div
                // biome-ignore lint/suspicious/noArrayIndexKey: a call stack has no other identity
                key={`${frame.label}:${index}`}
                className={`item frame-row${index === 0 ? ' current' : ''}`}
              >
                <span className="name">
                  <span className="mono">{frame.label}</span>
                  {act ? <span className="faint"> · {opName(act.op)}</span> : null}
                  {act?.wait ? <span className="faint"> · {waitText(act.wait.kind)}</span> : null}
                </span>
                <Source root={root} at={at} />
              </div>
            )
          })}
        </div>
      ) : (
        <div className="empty">主执行流已结束。</div>
      )}
      <div className="section">前台锁</div>
      <div className="item mono dim">
        {where.foreground.length ? where.foreground.join(' › ') : '（无）'}
      </div>
      {others.length > 0 ? (
        <details>
          <summary className="section">其他执行流（{others.length}）</summary>
          <div className="list">
            {others.map((fiber) => {
              const frame = fiber.frames.at(-1)
              const at = frame?.path.at(-1)?.source ?? frame?.source
              return (
                <div key={fiber.id} className="item">
                  <span className="name mono">
                    {fiber.kind === 'handler' ? '处理器' : '后台'} {fiber.id}
                    {frame ? <span className="faint"> · {frame.label}</span> : null}
                  </span>
                  {at ? <Source root={root} at={at} /> : null}
                </div>
              )
            })}
          </div>
        </details>
      ) : null}
      {here ? null : <div className="empty">没有活动位置。</div>}
    </>
  )
}

function opName(op: string): string {
  return op.startsWith('@') ? op : `@${op}`
}
function waitText(kind: string): string {
  return { park: '等待输入', child: '执行子块', call: '调用中', delay: '等待时间' }[kind] ?? kind
}

interface Draft {
  text: string
  error?: string
}
type Group = 'vars' | 'persistent' | 'slices'

export function VarsPanel({
  snapshot,
  outline,
  call,
}: {
  snapshot: Snapshot | null
  outline: Outline | null
  call: Call
}): ReactNode {
  const [drafts, setDrafts] = useState<Record<string, Draft>>({})
  const [warned, setWarned] = useState(false)
  const [confirming, setConfirming] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  if (!snapshot) return <div className="empty">游戏尚未开始，没有可修改的状态。</div>

  const key = (group: Group, name: string) => `${group}\u0000${name}`
  const pending = Object.entries(drafts)
  const invalid = pending.some(([, draft]) => draft.error)

  function edit(group: Group, name: string, kind: ValueKind, text: string, current: JsonValue) {
    const parsed = parseValue(kind, text)
    setDrafts((old) => {
      const next = { ...old }
      // Typing a value back to what the game holds drops the pending change.
      if (parsed.ok && JSON.stringify(parsed.value) === JSON.stringify(current))
        delete next[key(group, name)]
      else next[key(group, name)] = parsed.ok ? { text } : { text, error: parsed.error }
      return next
    })
  }
  async function apply(confirmed = warned) {
    if (!snapshot) return
    if (!confirmed) {
      setConfirming(true)
      return
    }
    const patch: Record<Group, Record<string, JsonValue>> = { vars: {}, persistent: {}, slices: {} }
    for (const [id, draft] of pending) {
      const [group, name] = id.split('\u0000') as [Group, string]
      const current = snapshot[group][name] ?? null
      const kind = group === 'slices' ? 'json' : kindOf(declared(group, name), current)
      const parsed = parseValue(kind, draft.text)
      if (parsed.ok) patch[group][name] = parsed.value
    }
    setBusy(true)
    setError(null)
    try {
      await call('state.set', {
        ...(Object.keys(patch.vars).length ? { vars: patch.vars } : {}),
        ...(Object.keys(patch.persistent).length ? { persistent: patch.persistent } : {}),
        ...(Object.keys(patch.slices).length ? { slices: patch.slices } : {}),
      })
      setDrafts({})
    } catch (caught) {
      setError(failure(caught))
    } finally {
      setBusy(false)
    }
  }
  function declared(group: Group, name: string): JsonValue | undefined {
    if (group === 'vars') return outline?.vars[name]
    if (group === 'persistent') return outline?.persistent[name]
    return undefined
  }
  function rows(group: Group, values: JsonObject) {
    const names = Object.keys(values).sort()
    if (!names.length) return <div className="empty">（无）</div>
    return (
      <div className="list">
        {names.map((name) => {
          const current = values[name] ?? null
          const kind = group === 'slices' ? 'json' : kindOf(declared(group, name), current)
          const draft = drafts[key(group, name)]
          const text = draft?.text ?? formatValue(kind, current)
          // Objects and arrays get a multi-line editor; scalars stay on one line.
          const multiline = kind === 'json' && current !== null && typeof current === 'object'
          const undeclared = group !== 'slices' && declared(group, name) === undefined
          return (
            <div key={name} className={`item var${draft ? ' changed' : ''}`}>
              <span
                className="name mono"
                title={undeclared ? '已从剧本中删除，保留到重新开始' : name}
              >
                {name}
                {undeclared ? <span className="faint"> ✕</span> : null}
              </span>
              <span>
                {kind === 'bool' ? (
                  <input
                    type="checkbox"
                    checked={text === 'true'}
                    onChange={(event) =>
                      edit(group, name, kind, String(event.target.checked), current)
                    }
                  />
                ) : multiline ? (
                  <textarea
                    value={text}
                    rows={Math.min(10, text.split('\n').length)}
                    spellCheck={false}
                    onChange={(event) => edit(group, name, kind, event.target.value, current)}
                  />
                ) : (
                  <input
                    type={kind === 'number' ? 'number' : 'text'}
                    className={kind === 'string' ? '' : 'mono'}
                    value={text}
                    spellCheck={false}
                    onChange={(event) => edit(group, name, kind, event.target.value, current)}
                    onKeyDown={(event) => {
                      if (event.key === 'Enter' && !invalid) void apply()
                    }}
                  />
                )}
                {draft?.error ? <div className="err">{draft.error}</div> : null}
              </span>
            </div>
          )
        })}
      </div>
    )
  }
  return (
    <>
      <RandomSection rng={snapshot.rng} />
      <div className="section">@state</div>
      {rows('vars', snapshot.vars)}
      <div className="section">@persistent</div>
      {rows('persistent', snapshot.persistent)}
      <div className="section">切片</div>
      {rows('slices', snapshot.slices)}
      {confirming ? (
        <div className="note">
          修改状态会经过存档与读档，回滚历史将被清空。
          <div className="actions">
            <button type="button" onClick={() => setConfirming(false)}>
              取消
            </button>
            <button
              type="button"
              className="primary"
              onClick={() => {
                setWarned(true)
                setConfirming(false)
                void apply(true)
              }}
            >
              知道了，继续
            </button>
          </div>
        </div>
      ) : null}
      {error ? <div className="note error">{error}</div> : null}
      <div className="actions">
        <button type="button" disabled={!pending.length || busy} onClick={() => setDrafts({})}>
          还原
        </button>
        <button
          type="button"
          className="primary"
          disabled={!pending.length || invalid || busy || confirming}
          onClick={() => void apply()}
        >
          应用{pending.length ? `（${pending.length}）` : ''}
        </button>
      </div>
    </>
  )
}

/** Seed and per-stream draw counts (D191); read-only, since editing them would fork the run. */
function RandomSection({ rng }: { rng: RandomState }): ReactNode {
  // Feedback names the seed it was for, so a load during the flash can't mislabel the new one.
  const [copied, setCopied] = useState<{ seed: number; ok: boolean } | null>(null)
  const streams = Object.entries(rng.streams ?? {}).sort(([a], [b]) => (a < b ? -1 : 1))
  const feedback = copied?.seed === rng.seed ? copied : null
  async function copy(seed: number) {
    let ok = true
    try {
      await navigator.clipboard.writeText(String(seed))
    } catch {
      ok = false
    }
    setCopied({ seed, ok })
    setTimeout(() => setCopied(null), ok ? 1200 : 3000)
  }
  return (
    <>
      <div className="section">随机数 · 分流的取值次数</div>
      <div className="list">
        <div className="item var">
          <span className="name">种子</span>
          <span className="row">
            <span className="mono grow" title="本局种子；读档后显示存档中的种子">
              {rng.seed}
            </span>
            <button
              type="button"
              title={feedback?.ok === false ? '复制失败，请手动选中种子复制' : '复制种子'}
              onClick={() => void copy(rng.seed)}
            >
              {feedback ? (feedback.ok ? '已复制' : '复制失败') : '复制'}
            </button>
          </span>
        </div>
        <div className="item var" title="剧本中的 random、pick、shuffle 等使用的默认分流">
          <span className="name mono">main</span>
          <span className="mono dim">{rng.counter}</span>
        </div>
        {streams.map(([name, counter]) => (
          <div key={name} className="item var">
            <span className="name mono" title={name}>
              {name}
            </span>
            <span className="mono dim">{counter}</span>
          </div>
        ))}
      </div>
    </>
  )
}

export function JumpPanel({
  outline,
  presets,
  current,
  running,
  root,
  call,
}: {
  outline: Outline | null
  presets: string[] | null
  current: string | null
  running: boolean
  root: string
  call: Call
}): ReactNode {
  const [query, setQuery] = useState('')
  const [preset, setPreset] = useState('')
  const [error, setError] = useState<string | null>(null)
  const labels = useMemo(() => {
    const words = query.trim().toLowerCase()
    return (outline?.labels ?? []).filter(
      (label) =>
        !words ||
        label.name.toLowerCase().includes(words) ||
        label.file.toLowerCase().includes(words),
    )
  }, [outline, query])
  async function jump(label: string) {
    setError(null)
    try {
      await call('exec.jump', { label, ...(preset ? { preset } : {}) })
    } catch (caught) {
      setError(failure(caught))
    }
  }
  const files = [...new Set(labels.map((label) => label.file))]
  return (
    <>
      <div className="row">
        <input
          className="grow"
          type="search"
          placeholder="搜索标签或文件"
          value={query}
          onChange={(event) => setQuery(event.target.value)}
        />
        <select
          value={preset}
          title="跳转时使用的状态"
          onChange={(event) => setPreset(event.target.value)}
        >
          <option value="">保留当前变量</option>
          {(presets ?? []).map((name) => (
            <option key={name} value={name}>
              预设：{name}
            </option>
          ))}
        </select>
      </div>
      {!running && !preset ? (
        <div className="note">游戏尚未开始：跳转需要先开始游戏，或选择一个预设。</div>
      ) : null}
      {error ? <div className="note error">{error}</div> : null}
      {files.map((file) => (
        <div key={file}>
          <div className="section mono">{file}</div>
          <div className="list">
            {labels
              .filter((label) => label.file === file)
              .map((label) => (
                <div
                  key={label.name}
                  className={`item frame-row${label.name === current ? ' current' : ''}`}
                >
                  <button
                    type="button"
                    className="link name mono"
                    disabled={label.params > 0 || (!running && !preset)}
                    title={label.params > 0 ? '带参数的标签不能直接跳转' : `跳到 ${label.name}`}
                    onClick={() => void jump(label.name)}
                  >
                    {label.name}
                    {label.params > 0 ? (
                      <span className="faint">（{label.params} 个参数）</span>
                    ) : null}
                  </button>
                  <Source root={root} at={{ file: label.file, line: label.line, col: 1 }} />
                </div>
              ))}
          </div>
        </div>
      ))}
      {outline && !labels.length ? <div className="empty">没有匹配的标签。</div> : null}
    </>
  )
}

export function PresetsPanel({
  presets,
  current,
  running,
  call,
  refresh,
}: {
  presets: string[] | null
  current: string | null
  running: boolean
  call: Call
  refresh(): void
}): ReactNode {
  const [name, setName] = useState('')
  const [from, setFrom] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  async function run(action: () => Promise<unknown>) {
    setBusy(true)
    setError(null)
    try {
      await action()
      refresh()
    } catch (caught) {
      setError(failure(caught))
    } finally {
      setBusy(false)
    }
  }
  const valid = PRESET_NAME.test(name)
  return (
    <>
      <div className="section">已保存（.hoshi/presets/）</div>
      {presets === null ? (
        <div className="empty">预设服务未连接。</div>
      ) : presets.length ? (
        <div className="list">
          {presets.map((preset) => (
            <div key={preset} className="item">
              <span className="name mono">{preset}</span>
              <button
                type="button"
                className="src"
                disabled={busy}
                title="全新开局后应用这个预设"
                onClick={() => void run(() => call('presets.apply', { name: preset }))}
              >
                应用
              </button>
            </div>
          ))}
        </div>
      ) : (
        <div className="empty">还没有预设。</div>
      )}
      <div className="section">保存当前状态</div>
      <div className="row">
        <input
          className="grow mono"
          placeholder="名字：字母、数字、_ 与 -"
          value={name}
          onChange={(event) => setName(event.target.value)}
        />
        <button
          type="button"
          className="primary"
          disabled={!running || !valid || busy}
          onClick={() =>
            void run(() =>
              call('presets.save', { name, ...(from && current ? { from: current } : {}) }),
            )
          }
        >
          {presets?.includes(name) ? '覆盖' : '保存'}
        </button>
      </div>
      <label className="row dim" style={{ marginTop: 6 }}>
        <input
          type="checkbox"
          checked={from && !!current}
          disabled={!current}
          onChange={(event) => setFrom(event.target.checked)}
        />
        从当前段落开始{current ? <span className="mono">（{current}）</span> : null}
      </label>
      {name && !valid ? <div className="err">名字只能包含字母、数字、_ 与 -</div> : null}
      {!running ? <div className="note">游戏尚未开始，没有可保存的状态。</div> : null}
      {error ? <div className="note error">{error}</div> : null}
    </>
  )
}

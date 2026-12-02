/** Overlay root (D176): docked panel or status pill, device frame, and the layers over the game. */
import type { ExecutionWhere, Viewport } from '@hoshigraph/core'
import type { DebugNotification, DebugSession, DevShell } from '@hoshigraph/runtime'
import { type ReactNode, useCallback, useEffect, useRef, useState } from 'react'
import { type Issues, mainLocation, position } from './client'
import { CompileCard, type Notice, Notices, RuntimeBlocker, SafeArea } from './issues'
import { DEVICES, device, frameRect, PANEL_WIDTH, type Rect } from './layout'
import {
  type Call,
  JumpPanel,
  type Outline,
  PresetsPanel,
  type Snapshot,
  VarsPanel,
  WherePanel,
} from './panels'

type Tab = 'where' | 'vars' | 'jump' | 'presets'
const TABS: { id: Tab; label: string }[] = [
  { id: 'where', label: '位置' },
  { id: 'vars', label: '变量' },
  { id: 'jump', label: '跳转' },
  { id: 'presets', label: '预设' },
]
export interface Prefs {
  open: boolean
  tab: Tab
  device: string
  safe: boolean
}
const DEFAULT_PREFS: Prefs = { open: false, tab: 'where', device: 'free', safe: false }

export interface DevtoolsProps {
  debug: DebugSession
  shell: DevShell
  root: string
  /** Positions the game element; the overlay owns its box while attached. */
  place(frame: Rect & { scale: number }): void
  prefs: Prefs
  savePrefs(prefs: Prefs): void
}

export function Devtools({
  debug,
  shell,
  root,
  place,
  prefs: initial,
  savePrefs,
}: DevtoolsProps): ReactNode {
  const [prefs, setPrefs] = useState<Prefs>({ ...DEFAULT_PREFS, ...initial })
  const update = useCallback(
    (patch: Partial<Prefs>) =>
      setPrefs((old) => {
        const next = { ...old, ...patch }
        savePrefs(next)
        return next
      }),
    [savePrefs],
  )
  const call: Call = useCallback((method, params) => debug.call(method, params), [debug])

  // Window size → frame rect for the game element.
  const [win, setWin] = useState({ w: innerWidth, h: innerHeight })
  useEffect(() => {
    const resize = () => setWin({ w: innerWidth, h: innerHeight })
    addEventListener('resize', resize)
    return () => removeEventListener('resize', resize)
  }, [])
  // Fullscreen shows the game element alone, so the panel and device frame step aside.
  const [fullscreen, setFullscreen] = useState(() => document.fullscreenElement !== null)
  useEffect(() => {
    const change = () => setFullscreen(document.fullscreenElement !== null)
    document.addEventListener('fullscreenchange', change)
    return () => document.removeEventListener('fullscreenchange', change)
  }, [])
  const open = prefs.open && !fullscreen
  const preset = device(fullscreen ? 'free' : prefs.device)
  const area = { x: 0, y: 0, w: Math.max(1, win.w - (open ? PANEL_WIDTH : 0)), h: win.h }
  const frame = frameRect(area, preset)
  const { x, y, w, h, scale } = frame
  useEffect(() => place({ x, y, w, h, scale }), [place, x, y, w, h, scale])
  // Device presets emulate their insets (a phone's notch); free mode uses the browser's env().
  const insets = preset.insets
  useEffect(() => shell.setInsets(insets ?? null), [shell, insets])

  // One integer per animation frame tells whether anything visible changed (D177).
  const [changes, setChanges] = useState(-1)
  const [viewport, setViewport] = useState<Viewport>(() => shell.viewport())
  useEffect(() => {
    let raf = 0
    const tick = () => {
      setChanges(shell.changes())
      setViewport(shell.viewport())
      raf = requestAnimationFrame(tick)
    }
    raf = requestAnimationFrame(tick)
    return () => cancelAnimationFrame(raf)
  }, [shell])

  const [where, setWhere] = useState<ExecutionWhere | null>(null)
  const [snapshot, setSnapshot] = useState<Snapshot | null>(null)
  const [outline, setOutline] = useState<Outline | null>(null)
  const [presets, setPresets] = useState<string[] | null>([])
  // Diagnostics sent before this component subscribed are read once here.
  const [issues, setIssues] = useState<Issues>(() => shell.issues())
  const [hidden, setHidden] = useState<Issues['runtime'] | null>(null)
  const [notices, setNotices] = useState<Notice[]>([])
  const [outlineVersion, setOutlineVersion] = useState(0)
  const [presetVersion, setPresetVersion] = useState(0)
  const noticeId = useRef(0)

  // biome-ignore lint/correctness/useExhaustiveDependencies: the counter is the refetch trigger
  useEffect(() => {
    let live = true
    call('exec.where', {}).then(
      (result) => live && setWhere(result),
      () => live && setWhere(null),
    )
    return () => {
      live = false
    }
  }, [call, changes])
  const needsState = prefs.open && prefs.tab === 'vars'
  // biome-ignore lint/correctness/useExhaustiveDependencies: the counter is the refetch trigger
  useEffect(() => {
    if (!needsState) return
    let live = true
    call('state.get', {}).then(
      ({ state, persistent }) => {
        if (live)
          setSnapshot({
            vars: state.vars,
            slices: state.slices,
            persistent: persistent.vars,
            rng: state.rng,
          })
      },
      () => live && setSnapshot(null),
    )
    return () => {
      live = false
    }
  }, [call, changes, needsState])
  // biome-ignore lint/correctness/useExhaustiveDependencies: the counter is the refetch trigger
  useEffect(() => {
    let live = true
    call('program.outline', {}).then(
      (result) => live && setOutline(result),
      () => live && setOutline(null),
    )
    return () => {
      live = false
    }
  }, [call, outlineVersion])
  const needsPresets = prefs.open && (prefs.tab === 'presets' || prefs.tab === 'jump')
  // biome-ignore lint/correctness/useExhaustiveDependencies: the counter is the refetch trigger
  useEffect(() => {
    if (!needsPresets) return
    let live = true
    call('presets.list', {}).then(
      (result) => live && setPresets(result),
      () => live && setPresets(null),
    )
    return () => {
      live = false
    }
  }, [call, needsPresets, presetVersion, prefs.tab])

  useEffect(
    () =>
      debug.subscribe((notification: DebugNotification) => {
        if (notification.method === 'diagnostic') setIssues(notification.params)
        else if (notification.method === 'reloaded') {
          const report = notification.params
          const id = ++noticeId.current
          setNotices((old) => [...old, { id, report }])
          setOutlineVersion((version) => version + 1)
          // Restarts stay until closed; milder outcomes fade on their own.
          if (report.how === 'exact' || report.how === 'successor')
            setTimeout(
              () => setNotices((old) => old.filter((item) => item.id !== id)),
              report.how === 'exact' ? 2000 : 5000,
            )
        }
      }),
    [debug],
  )

  // Toggle with ` unless the player is typing.
  useEffect(() => {
    const key = (event: KeyboardEvent) => {
      if (event.key !== '`' || event.altKey || event.ctrlKey || event.metaKey) return
      const target = event.composedPath()[0]
      if (
        target instanceof HTMLElement &&
        (target.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(target.tagName))
      )
        return
      event.preventDefault()
      event.stopPropagation()
      setPrefs((old) => {
        const next = { ...old, open: !old.open }
        savePrefs(next)
        return next
      })
    }
    addEventListener('keydown', key, true)
    return () => removeEventListener('keydown', key, true)
  }, [savePrefs])

  const here = mainLocation(where)
  const errors = issues.compile.length + issues.runtime.length
  const showRuntime = issues.runtime.length > 0 && issues.runtime !== hidden
  const restartLabel =
    here && outline?.labels.some((label) => label.name === here.label && label.params === 0)
      ? here.label
      : null
  const status = (
    <>
      <span className="where mono">
        {here ? (
          <>
            {position(here.source)} <span className="faint">· {here.label}</span>
          </>
        ) : (
          <span className="dim">标题 / 未开始</span>
        )}
      </span>
      {errors ? (
        <span className="badge" title="错误">
          {errors}
        </span>
      ) : null}
    </>
  )

  return (
    <div className="root">
      <div className="frame" style={{ left: x, top: y, width: w * scale, height: h * scale }}>
        {prefs.safe ? (
          <div
            className="frame"
            style={{ width: w, height: h, transform: `scale(${scale})`, transformOrigin: '0 0' }}
          >
            <SafeArea viewport={viewport} size={{ w, h }} />
          </div>
        ) : null}
        <CompileCard issues={issues.compile} root={root} />
        {showRuntime ? (
          <RuntimeBlocker
            issues={issues.runtime}
            root={root}
            restartLabel={restartLabel}
            onDismiss={() => {
              setHidden(issues.runtime)
              shell.dismissError()
            }}
            onNewGame={() => {
              shell.dismissError()
              shell.newGame()
            }}
            onTitle={() => {
              // The halted VM (and its diagnostic) stays until a new game replaces it.
              setHidden(issues.runtime)
              shell.dismissError()
              shell.title()
            }}
            onRestartLabel={() => {
              if (!restartLabel) return
              shell.dismissError()
              void call('exec.jump', { label: restartLabel }).catch(() => {})
            }}
          />
        ) : null}
        <Notices
          notices={notices}
          root={root}
          onClose={(id) => setNotices((old) => old.filter((item) => item.id !== id))}
        />
      </div>
      {open ? (
        <div className="panel live" style={{ width: PANEL_WIDTH }}>
          <div className="head">
            <div className="row">{status}</div>
            <div className="row">
              <select
                value={preset.id}
                title="设备"
                onChange={(event) => update({ device: event.target.value })}
              >
                {DEVICES.map((item) => (
                  <option key={item.id} value={item.id}>
                    {item.label}
                  </option>
                ))}
              </select>
              <span className="faint mono grow">
                {w}×{h}
                {scale < 1 ? ` · 显示为 ${Math.round(scale * 100)}%` : ''}
              </span>
              <label className="row dim">
                <input
                  type="checkbox"
                  checked={prefs.safe}
                  onChange={(event) => update({ safe: event.target.checked })}
                />
                安全区
              </label>
              <button type="button" title="收起（`）" onClick={() => update({ open: false })}>
                ✕
              </button>
            </div>
          </div>
          <div className="tabs" role="tablist">
            {TABS.map((tab) => (
              <button
                key={tab.id}
                type="button"
                role="tab"
                aria-selected={prefs.tab === tab.id}
                onClick={() => update({ tab: tab.id })}
              >
                {tab.label}
              </button>
            ))}
          </div>
          <div className="body">
            {prefs.tab === 'where' ? <WherePanel where={where} root={root} /> : null}
            {prefs.tab === 'vars' ? (
              <VarsPanel snapshot={snapshot} outline={outline} call={call} />
            ) : null}
            {prefs.tab === 'jump' ? (
              <JumpPanel
                outline={outline}
                presets={presets}
                current={here?.label ?? null}
                running={!!where}
                root={root}
                call={call}
              />
            ) : null}
            {prefs.tab === 'presets' ? (
              <PresetsPanel
                presets={presets}
                current={here?.label ?? null}
                running={!!where}
                call={call}
                refresh={() => setPresetVersion((version) => version + 1)}
              />
            ) : null}
          </div>
        </div>
      ) : (
        <button
          type="button"
          className="pill live"
          title="打开调试浮层（`）"
          onClick={() => update({ open: true })}
        >
          {status}
          <span className="key">`</span>
        </button>
      )}
    </div>
  )
}

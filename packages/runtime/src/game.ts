/**
 * Browser shell (D169): DOM, Pixi stage, React UI root, audio, input and the system screen flow
 * `splash → title → game`, with menu / saveload / settings / gallery / backlog screens over it.
 * VM lifecycle lives in `session.ts`; this file only asks it for frames and forwards actions.
 */
import {
  type CaptureReport,
  computeViewport,
  type Insets,
  type Recording,
  type RenderFrame,
  replayTo,
  type SaveData,
  type StageNode,
  toDesign,
} from '@hoshigraph/core'
import type {
  BacklogEntry,
  BacklogProps,
  EndingInfo,
  EndingProps,
  SaveSlotInfo,
  SettingsProps,
  SplashItem,
} from '@hoshigraph/plugin-sdk'
import { Stage } from '@hoshigraph/stage'
import { createClock, defaultSlots, type PlayMode, type UiHost, UiRoot } from '@hoshigraph/ui-kit'
import { createElement } from 'react'
import { flushSync } from 'react-dom'
import { createRoot } from 'react-dom/client'
import { type AudioPlayer, createAudioPlayer } from './audio'
import { createHowlerBackend } from './howler'
import { type GameInput, mapInput } from './input'
import { createSession, message, type Session, type TitleSession } from './session'
import { settingGroups } from './shell/settings'
import { staticTitleFrame, withMusic } from './shell/title'
import { type GalleryIndex, observeUnlocks } from './shell/unlocks'
import { createIndexedDBStorage } from './storage'
import type { CaptureControl, GameHandle, StartGameOptions } from './types'

type Phase = 'splash' | 'title' | 'game'
type Screen = 'menu' | 'save' | 'load' | 'settings' | 'gallery' | 'backlog'
interface Confirmation {
  message: string
  confirm(): void
}
const SLOT_COUNT = 12
const VIDEO = /\.(mp4|webm|ogv|mov)$/i

export async function startGame(options: StartGameOptions): Promise<GameHandle> {
  const { game, element, dev = false } = options
  // Capture mode (D206): no splash, title, audio or animation loop; frames come only from capture().
  const capturing = options.capture === true
  const storage =
    options.storage ?? (await createIndexedDBStorage(game.game?.id ?? game.content.ir))
  const closeStorage = (): void => {
    if (!options.storage) storage.close?.()
  }
  let errorText: string | null = null,
    shellDirty = true,
    destroyed = false
  let session: Session
  try {
    session = await createSession({
      game,
      storage,
      dev,
      onError: (text) => showError('storage', text),
    })
  } catch (error) {
    closeStorage()
    throw error
  }
  const root = document.createElement('div')
  root.className = 'hg-game'
  root.tabIndex = 0
  root.style.cssText =
    'position:relative;width:100%;height:100%;overflow:hidden;background:#000;outline:none'
  element.append(root)
  let stage: Stage
  try {
    stage = await Stage.create({
      host: root,
      assets: (name) => game.assets[name],
      motions: session.runtime.motions,
      warn: (text) => {
        if (dev) console.warn(text)
      },
    })
  } catch (error) {
    root.remove()
    await session.dispose()
    closeStorage()
    throw error
  }
  const uiElement = document.createElement('div')
  uiElement.style.cssText = 'position:absolute;inset:0;pointer-events:none'
  root.append(uiElement)
  const react = createRoot(uiElement),
    clock = createClock()
  const audio: AudioPlayer = capturing
    ? { sync() {}, unlock() {}, destroy() {} }
    : createAudioPlayer(
        createHowlerBackend(),
        (name) => game.assets[name],
        (text) => {
          if (dev) console.warn(text)
        },
      )
  // Derived from the bundle and plugin registrations; recomputed after a hot reload.
  let slotComponents = defaultSlots,
    gallery: GalleryIndex = { cg: new Set(), endings: new Set(), music: new Set() },
    hasGallery = false,
    titleConfig = game.screens.title
  function readContent(): void {
    slotComponents = {
      ...defaultSlots,
      ...Object.fromEntries(
        Object.entries(session.runtime.slots).map(([name, slot]) => [name, slot.component]),
      ),
      ...options.slots,
    } as typeof defaultSlots
    gallery = {
      cg: new Set(game.gallery.cg ?? []),
      endings: new Set(game.endings),
      music: new Set((game.gallery.music ?? []).map((track) => track.asset)),
    }
    hasGallery = gallery.cg.size + gallery.endings.size + gallery.music.size > 0
    titleConfig = game.screens.title
  }
  readContent()

  let phase: Phase = 'game',
    stack: Screen[] = [],
    confirmation: Confirmation | null = null,
    busy = false
  let title: TitleSession | null = null,
    phaseRestore = true,
    musicRoom: string | null = null
  let mode: RenderFrame['mode'] = 'restore'
  let slots: SaveSlotInfo[] = emptySlots(),
    latestSave: number | null = null
  let previousPanel = '',
    previousRevision = -1,
    uiGeneration = 0,
    changes = 0,
    externalErrors = false,
    knownVm: ReturnType<Session['vm']> = null
  let viewport = computeViewport({ screen: { w: 1, h: 1 } })
  /** Injected device insets (capture, devtools device presets); `null` reads CSS env(). */
  let insetsOverride: Insets | null = null
  /** Capture only: the tick the stage and UI are drawn at, ahead of the VM clock (D206). */
  let displayNow: number | null = null
  let shownPlayMode: PlayMode = null
  let raf = 0,
    lastTime: number | undefined

  const dirty = (): void => {
    shellDirty = true
  }
  /** Pauses the game on an error; with an overlay attached it also lists the error there (D178). */
  function showError(code: string, text: string): void {
    errorText = text
    if (externalErrors) session.report({ code, severity: 'error', message: text })
    shellDirty = true
  }
  function fail(error: unknown): void {
    if (destroyed) return
    showError('exception', message(error))
  }
  function enter(next: Phase): void {
    if (phase === 'title' && next !== 'title') {
      title?.dispose()
      title = null
      musicRoom = null
    }
    phase = next
    stack = []
    confirmation = null
    // Only the first frame of a phase restores; restoring every frame would remount the UI
    // (and restart the splash timer) on each frame.
    phaseRestore = true
    if (next === 'title') {
      title = session.startTitle()
      void refreshSlots()
    }
    dirty()
    root.focus()
  }
  /** Leaves the splash for the title screen, or straight into the game when it is disabled. */
  function afterSplash(): void {
    if (titleConfig === false) newGame()
    else enter('title')
  }
  function newGame(): void {
    try {
      session.restart()
      enter('game')
    } catch (error) {
      fail(error)
    }
  }
  function open(screen: Screen): void {
    if (busy) return
    stack = [...stack, screen]
    if (screen === 'save' || screen === 'load') void refreshSlots()
    dirty()
  }
  function back(): void {
    if (confirmation) confirmation = null
    else if (stack.length > 0) stack = stack.slice(0, -1)
    else return
    if (musicRoom && !stack.includes('gallery')) musicRoom = null
    errorText = null
    dirty()
    if (stack.length === 0) root.focus()
  }
  function ask(text: string, confirm: () => void): void {
    confirmation = {
      message: text,
      confirm: () => {
        confirmation = null
        dirty()
        confirm()
      },
    }
    dirty()
  }
  async function refreshSlots(): Promise<void> {
    try {
      const stored = await storage.saves.list()
      if (destroyed) return
      slots = emptySlots()
      latestSave = null
      let latest = -Infinity
      for (const { index, summary } of stored) {
        if (index < 0 || index >= SLOT_COUNT) continue
        slots[index] = { index, summary }
        if (summary.createdAt > latest) {
          latest = summary.createdAt
          latestSave = index
        }
      }
      dirty()
    } catch (error) {
      showError('storage', `Storage error: ${message(error)}`)
    }
  }
  async function save(index: number): Promise<void> {
    const vm = session.vm()
    if (!vm) return
    const createdAt = Date.now()
    await storage.saves.put(index, {
      save: vm.save(),
      summary: { text: summaryText(vm), time: new Date(createdAt).toLocaleString(), createdAt },
    })
    await refreshSlots()
  }
  async function load(index: number): Promise<void> {
    const stored = await storage.saves.get(index)
    if (!stored || destroyed) return
    session.load(stored.save)
    enter('game')
  }
  async function run(action: () => Promise<void>): Promise<void> {
    if (busy) return
    busy = true
    try {
      await action()
    } catch (error) {
      fail(error)
    } finally {
      busy = false
      dirty()
    }
  }
  function pick(mode: 'save' | 'load', index: number): void {
    if (mode === 'load') void run(() => load(index))
    else if (slots[index]?.summary)
      ask(`覆盖存档 ${String(index + 1).padStart(2, '0')}？`, () => void run(() => save(index)))
    else void run(() => save(index))
  }
  /** Picks the text a player would recognize the save by: the line, or the options offered. */
  function summaryText(vm: NonNullable<ReturnType<Session['vm']>>): string {
    const prompt = vm.prompt()?.prompt
    const show = prompt?.show
    if (show && typeof show === 'object' && !Array.isArray(show) && typeof show.text === 'string')
      return show.text
    if (prompt?.options && prompt.options.length > 0)
      return prompt.options.map((option) => option.label).join(' / ')
    return vm.waiting()?.label ?? game.entry
  }
  function rollback(): void {
    if (stack.length === 0 && !busy && session.rollback()) {
      errorText = null
      dirty()
    }
  }
  /**
   * Backlog entries with prompts (D181), each with the rollback steps that reach it. The newest
   * history entry is the current point unless the game has already left it (e.g. during a wait).
   */
  function backlog(): { entry: BacklogEntry; steps: number }[] {
    const history = session.backlog()
    const newest = history.length - 1
    const left = history.at(-1)?.exit != null ? 1 : 0
    return history.flatMap(({ prompt, exit }, index) =>
      prompt
        ? [
            {
              entry: {
                kind: prompt.kind,
                show: prompt.show ?? null,
                options: (prompt.options ?? []).map((option) => ({
                  label: option.label,
                  input: option.input,
                })),
                input: exit?.kind === 'input' ? exit.input : null,
              } as BacklogEntry,
              steps: newest - index + left,
            },
          ]
        : [],
    )
  }
  function jump(steps: number): void {
    back()
    if (steps > 0 && !busy && session.rollback(steps)) errorText = null
    dirty()
  }
  function setPreference(name: string, value: Parameters<Session['setPreference']>[1]): void {
    try {
      session.setPreference(name, value)
    } catch {
      // Out-of-range values from a replaced settings component are ignored (SettingItem.set).
    }
    dirty()
  }
  function fullscreenGroup(): SettingsProps['groups'] {
    if (!document.fullscreenEnabled) return []
    return [
      {
        name: '画面',
        items: [
          {
            type: 'bool',
            name: 'fullscreen',
            label: '全屏',
            value: document.fullscreenElement !== null,
            set: (value) => {
              const request = value
                ? element.requestFullscreen()
                : document.fullscreenElement
                  ? document.exitFullscreen()
                  : Promise.resolve()
              void request.catch(() => {})
            },
          },
        ],
      },
    ]
  }

  const host: UiHost = {
    clock,
    mode: () => mode,
    inline: (command) => {
      if (!destroyed && phase === 'game') session.inline(command)
    },
    actions: {
      save: () => open('save'),
      load: () => open('load'),
      rollback,
      canRollback: () => stack.length === 0 && (session.vm()?.history.back ?? 0) > 0,
      backlog: () => open('backlog'),
      playMode: () => session.playMode(),
      toggle: (next) => {
        session.setPlayMode(session.playMode() === next ? null : next)
        dirty()
      },
    },
  }

  // Own keys only: an ending named like an Object.prototype member still shows its name.
  const endingInfo = (name: string): EndingInfo => {
    const titles = game.gallery.endings ?? {}
    return { name, title: (Object.hasOwn(titles, name) && titles[name]) || name }
  }

  /** Shell-owned slots in stacking order; the confirmation always comes last (topmost). */
  function shellSlots(): { key: string; slot: string; props: unknown }[] {
    const entries: { key: string; slot: string; props: unknown }[] = []
    if (phase === 'splash') {
      const items: SplashItem[] = (game.screens.splash || []).map((item) => ({
        name: item.src,
        url: game.assets[item.src] ?? null,
        kind: VIDEO.test(game.assets[item.src] ?? '') ? 'video' : 'image',
        duration: item.duration ?? 3000,
        skippable: item.skippable ?? true,
      }))
      entries.push({ key: 'splash', slot: 'system.splash', props: { items, finish: afterSplash } })
    } else if (phase === 'title' && stack.length === 0)
      entries.push({
        key: 'title',
        slot: 'system.title',
        props: {
          title: game.title ?? null,
          start: newGame,
          continue: latestSave === null ? null : () => void run(() => load(latestSave ?? 0)),
          load: () => open('load'),
          settings: () => open('settings'),
          gallery: hasGallery ? () => open('gallery') : null,
        },
      })
    else if (phase === 'game') {
      const vm = session.vm()
      // A finished game shows the end screen over its last frame instead of the quick menu (D197).
      if (vm?.status === 'ended' && !errorText) {
        const reached = vm.state.ended?.ending ?? null
        const unlocked = session.unlocks().endings
        entries.push({
          key: 'ending',
          slot: 'system.ending',
          props: {
            ending: reached === null ? null : endingInfo(reached),
            endings: game.endings.map((name) => ({
              ...endingInfo(name),
              unlocked: name === reached || unlocked.includes(name),
            })),
            next: titleConfig === false ? 'restart' : 'title',
            leave: leaveGame,
          } satisfies EndingProps,
        })
      } else entries.push({ key: 'quickmenu', slot: 'hud.quickmenu', props: {} })
    }
    stack.forEach((screen, depth) => {
      const key = `${screen}:${depth}`
      if (depth < stack.length - 1) return
      switch (screen) {
        case 'menu':
          entries.push({
            key,
            slot: 'system.menu',
            props: {
              save: () => open('save'),
              load: () => open('load'),
              settings: () => open('settings'),
              backlog: () => open('backlog'),
              title: () => ask('返回标题画面？未保存的进度将会丢失。', () => enter('title')),
              close: back,
            },
          })
          break
        case 'save':
        case 'load':
          entries.push({
            key,
            slot: 'system.saveload',
            props: {
              mode: screen,
              slots,
              pick: (index: number) => pick(screen, index),
              close: back,
            },
          })
          break
        case 'settings':
          entries.push({
            key,
            slot: 'system.settings',
            props: {
              groups: settingGroups(
                session.settings,
                session.preferences,
                setPreference,
                fullscreenGroup(),
              ),
              close: back,
            },
          })
          break
        case 'backlog': {
          const items = backlog()
          entries.push({
            key,
            slot: 'system.backlog',
            props: {
              entries: items.map((item) => item.entry),
              jump: (index: number) => jump(items[index]?.steps ?? 0),
              close: back,
            } satisfies BacklogProps,
          })
          break
        }
        case 'gallery': {
          const unlocked = session.unlocks()
          entries.push({
            key,
            slot: 'system.gallery',
            props: {
              cg: [...gallery.cg].map((name) => ({
                name,
                url: game.assets[name] ?? null,
                unlocked: unlocked.cg.includes(name),
              })),
              endings: game.endings.map((name) => ({
                ...endingInfo(name),
                unlocked: unlocked.endings.includes(name),
              })),
              music: (game.gallery.music ?? []).map((track) => ({
                ...track,
                unlocked: unlocked.music.includes(track.asset),
              })),
              playing: musicRoom,
              play: (asset: string | null) => {
                musicRoom = asset
                dirty()
              },
              close: back,
            },
          })
          break
        }
      }
    })
    if (confirmation)
      entries.push({
        key: 'confirm',
        slot: 'system.confirm',
        props: { message: confirmation.message, confirm: confirmation.confirm, cancel: back },
      })
    return entries
  }

  const panel = document.createElement('div')
  panel.dataset.hgBlock = ''
  panel.style.cssText =
    'position:absolute;inset:0;z-index:10;display:none;align-items:center;justify-content:center;flex-direction:column;gap:16px;background:#111e;color:white;padding:24px;white-space:pre-wrap;overflow:auto'
  root.append(panel)
  const leaveGame = (): void => {
    errorText = null
    if (titleConfig === false) newGame()
    else enter('title')
  }
  function renderPanel(): void {
    const vm = phase === 'game' ? session.vm() : null
    const diagnostic = vm?.diagnostic
    // Player-mode error display only: an attached overlay shows errors itself, and the
    // ending is the `system.ending` slot (D197).
    const content = externalErrors
      ? ''
      : (errorText ??
        (diagnostic
          ? `${diagnostic.code}: ${diagnostic.message}\n${game.program.files[diagnostic.src.f] ?? '<unknown>'}:offset ${diagnostic.src.s}`
          : ''))
    if (content === previousPanel) return
    previousPanel = content
    panel.replaceChildren()
    panel.style.display = content ? 'flex' : 'none'
    if (!content) return
    const text = document.createElement('div')
    text.textContent = content
    panel.append(text)
    const button = document.createElement('button')
    button.type = 'button'
    button.textContent = titleConfig === false ? '从头开始' : '返回标题'
    button.onclick = leaveGame
    panel.append(button)
    if (session.vm() && errorText) {
      const close = document.createElement('button')
      close.type = 'button'
      close.textContent = '返回'
      close.onclick = () => {
        errorText = null
        dirty()
        root.focus()
      }
      panel.append(close)
    }
  }
  function resize(): void {
    const size = { w: Math.max(1, root.clientWidth), h: Math.max(1, root.clientHeight) }
    viewport = computeViewport({
      screen: size,
      dpr: devicePixelRatio || 1,
      insets: insetsOverride ?? envInsets(probe),
    })
    stage.resize(viewport, size)
    dirty()
  }
  // Reads env(safe-area-inset-*); the page needs viewport-fit=cover for non-zero values.
  const probe = document.createElement('div')
  probe.style.cssText =
    'position:absolute;visibility:hidden;pointer-events:none;padding:env(safe-area-inset-top) env(safe-area-inset-right) env(safe-area-inset-bottom) env(safe-area-inset-left)'
  root.append(probe)
  const observer = new ResizeObserver(resize)
  observer.observe(root)
  resize()

  /** The frame for the current phase; system screens and the splash pause the game clock. */
  function nextFrame(dt: number): RenderFrame | null {
    if (phase === 'game') {
      const paused = capturing || stack.length > 0 || !!confirmation || !!errorText || busy
      const next = session.frame(dt, paused)
      const vm = session.vm()
      if (next && vm && (next.revision !== previousRevision || next.mode === 'restore'))
        observeUnlocks(next, vm, gallery, (kind, id) => session.unlock(kind, id))
      return next
    }
    if (phase === 'title') {
      const configured = titleConfig === false ? {} : titleConfig
      const base = title
        ? title.frame(dt)
        : staticTitleFrame(configured, phaseRestore ? 'restore' : 'live')
      phaseRestore = false
      const music = musicRoom ?? (base.audio.channels.music ? null : configured.music)
      return withMusic(base, music)
    }
    const splash = staticTitleFrame({}, phaseRestore ? 'restore' : 'live')
    phaseRestore = false
    return splash
  }
  function frame(time: number): void {
    if (destroyed) return
    const dt = lastTime === undefined ? 0 : Math.min(100, Math.max(0, time - lastTime))
    lastTime = time
    draw(dt)
    raf = requestAnimationFrame(frame)
  }
  /** One shell frame: asks the session for a frame and hands it to the stage, UI and audio. */
  function draw(dt: number): RenderFrame | null {
    const current = session.vm()
    if (current !== knownVm) {
      knownVm = current
      // A debug client (overlay, MCP) replaced the game VM: show it, whatever screen was up.
      if (current && (phase !== 'game' || stack.length > 0 || confirmation || errorText)) {
        errorText = null
        enter('game')
      }
    }
    const rendered = nextFrame(dt)
    const next =
      rendered && displayNow !== null
        ? { ...rendered, now: Math.max(rendered.now, displayNow) }
        : rendered
    if (session.playMode() !== shownPlayMode) {
      shownPlayMode = session.playMode()
      shellDirty = true
    }
    if (next) {
      mode = next.mode
      if (mode === 'restore') uiGeneration++
      // Commit React synchronously so mode() stays tied to this frame, including effects.
      flushSync(() => {
        clock.set(next.now)
        stage.render(next)
        if (next.revision !== previousRevision || shellDirty || mode === 'restore') {
          changes++
          react.render(
            createElement(UiRoot, {
              key: uiGeneration,
              host,
              viewport,
              mounted: phase === 'game' ? next.ui : [],
              shell: shellSlots(),
              slots: slotComponents,
            }),
          )
        }
      })
      audio.sync(next, session.preferences)
      previousRevision = next.revision
      shellDirty = false
    }
    renderPanel()
    return next
  }
  function input(event: GameInput, original: Event): void {
    audio.unlock()
    if (busy || errorText || phase === 'splash') return
    const system = phase !== 'game' || stack.length > 0 || confirmation !== null
    const vm = phase === 'game' ? session.vm() : null
    const decision = mapInput(event, {
      prompt: vm?.prompt()?.prompt ?? null,
      system,
      back: vm?.history.back ?? 0,
      forward: vm?.history.forward ?? 0,
      skipping: session.playMode() === 'skip',
    })
    if (!decision) return
    original.preventDefault()
    if (decision.kind === 'close') back()
    else if (decision.kind === 'menu') {
      // The end screen is the only way out of a finished game (D197).
      if (vm && vm.status !== 'ended') open('menu')
    } else if (decision.kind === 'rollback') rollback()
    else if (decision.kind === 'rollforward') session.rollforward()
    else if (decision.kind === 'stopSkip') session.setPlayMode(null)
    else if (decision.kind === 'input') vm?.input(decision.input)
  }
  const blocked = (event: Event): boolean =>
    event.target instanceof Element &&
    !!event.target.closest('button,a,input,textarea,select,[contenteditable],[data-hg-block]')
  const click = (event: MouseEvent): void => {
    if (!blocked(event)) root.focus()
    input({ kind: 'click', button: event.button, blocked: blocked(event) }, event)
  }
  const contextmenu = (event: MouseEvent): void =>
    input({ kind: 'context', blocked: blocked(event) }, event)
  const key = (event: KeyboardEvent): void => {
    // Focus falls back to <body> when a focused control unmounts (e.g. the name input).
    const target = event.target
    if (target !== document.body && !(target instanceof Node && root.contains(target))) return
    input(
      {
        kind: 'key',
        key: event.key,
        blocked: blocked(event),
        modified: event.altKey || event.ctrlKey || event.metaKey,
        repeat: event.repeat,
      },
      event,
    )
  }
  const wheel = (event: WheelEvent): void =>
    input({ kind: 'wheel', deltaY: event.deltaY, blocked: blocked(event) }, event)
  const unlock = (): void => audio.unlock()
  const pagehide = (): void => {
    void session.flush()
  }
  root.addEventListener('pointerdown', unlock, true)
  document.addEventListener('keydown', key)
  document.addEventListener('fullscreenchange', dirty)
  root.addEventListener('click', click)
  root.addEventListener('contextmenu', contextmenu)
  root.addEventListener('wheel', wheel, { passive: false })
  window.addEventListener('pagehide', pagehide)
  if (capturing) enter('game')
  else {
    if (game.screens.splash && game.screens.splash.length > 0) enter('splash')
    else afterSplash()
    root.focus()
    raf = requestAnimationFrame(frame)
  }

  /** Frames of a capture: drawn on demand, never advancing the VM themselves. */
  const captureControl: CaptureControl = {
    setInsets(next) {
      insetsOverride = next
      resize()
    },
    show(save: SaveData, carried) {
      session.load(save, carried)
      enter('game')
      // The final frame shows the prompt as a player sees it once text has fully revealed,
      // without advancing the VM (timers must not fire).
      const vm = session.vm()
      const ready = vm?.prompt()?.prompt?.ready
      displayNow = typeof ready === 'number' ? ready : null
      draw(0)
    },
    async replay(recording: Recording, tick: number) {
      // A transition snapshots the outgoing picture when it starts, so every texture shown on
      // the way must be loaded before drawing: a first pass only collects the nodes.
      const shown: StageNode[] = []
      const collect = (): void => {
        shown.push(...(session.frame(0, true)?.stage.nodes ?? []))
      }
      const first = session.replay(recording)
      collect()
      replayTo(first, tick, collect)
      await stage.preload(shown)
      const cursor = session.replay(recording)
      enter('game')
      displayNow = null
      draw(0)
      replayTo(cursor, tick, () => draw(0))
    },
    async settle() {
      const first = draw(0)
      await Promise.all([
        first ? stage.preload(first.stage.nodes) : undefined,
        document.fonts.ready,
        ...[...root.querySelectorAll('img')].map((image) => image.decode().catch(() => {})),
      ])
      await new Promise((resolve) => requestAnimationFrame(resolve))
      // Redraw with loaded textures; the frame itself is unchanged.
      shellDirty = true
      draw(0)
      return { slots: measureSlots(root, uiElement, viewport), diagnostics: captureDiagnostics() }
    },
  }
  function captureDiagnostics(): CaptureReport['diagnostics'] {
    const issues = session.issues()
    return [...issues.compile, ...issues.runtime].map(({ code, severity, message }) => ({
      code,
      severity: severity === 'error' || severity === 'warning' ? severity : 'info',
      message,
    }))
  }
  return {
    reload(bundle) {
      const report = session.reload(bundle)
      // A hot reload keeps the player's screen; only debug replacements force the game view.
      knownVm = session.vm()
      readContent()
      stage.setMotions(session.runtime.motions)
      stage.invalidate(report.assets)
      // The title show is a function of content and persistent data: rerun it from the start.
      if (phase === 'title') {
        title?.dispose()
        title = session.startTitle()
        phaseRestore = true
      }
      errorText = null
      dirty()
      return report
    },
    diagnostics(list) {
      const text = session.diagnostics(list)
      // The overlay shows compile errors without pausing: the previous build keeps running.
      if (!externalErrors) errorText = text
      dirty()
    },
    debug: () => session.debug(),
    capture() {
      if (!capturing) throw new Error('Capture controls require capture mode')
      return captureControl
    },
    dev() {
      if (!dev) throw new Error('Development controls require dev mode')
      return {
        viewport: () => viewport,
        setInsets(next) {
          insetsOverride = next
          resize()
        },
        changes: () => changes,
        externalErrors(on) {
          externalErrors = on
          // Compile errors sent before the overlay attached no longer pause the game.
          if (on) errorText = null
          previousPanel = '\0' // force the next renderPanel() to redraw
        },
        issues: () => session.issues(),
        dismissError() {
          errorText = null
          dirty()
          root.focus()
        },
        newGame,
        title: leaveGame,
      }
    },
    vm: () => {
      const vm = session.vm()
      if (!vm) throw new Error('No running game')
      return vm
    },
    setPreference(name, value) {
      if (destroyed) throw new Error('Game has been destroyed')
      session.setPreference(name, value)
      dirty()
    },
    destroy() {
      if (destroyed) return
      destroyed = true
      const saved = session.dispose()
      title?.dispose()
      cancelAnimationFrame(raf)
      observer.disconnect()
      root.removeEventListener('pointerdown', unlock, true)
      document.removeEventListener('keydown', key)
      document.removeEventListener('fullscreenchange', dirty)
      root.removeEventListener('click', click)
      root.removeEventListener('contextmenu', contextmenu)
      root.removeEventListener('wheel', wheel)
      window.removeEventListener('pagehide', pagehide)
      react.unmount()
      audio.destroy()
      stage.destroy()
      root.remove()
      void saved.finally(closeStorage)
    },
  }
}

function emptySlots(): SaveSlotInfo[] {
  return Array.from({ length: SLOT_COUNT }, (_, index) => ({ index, summary: null }))
}

function envInsets(probe: HTMLElement): Insets {
  const style = getComputedStyle(probe)
  const px = (value: string): number => Number.parseFloat(value) || 0
  return {
    top: px(style.paddingTop),
    right: px(style.paddingRight),
    bottom: px(style.paddingBottom),
    left: px(style.paddingLeft),
  }
}

/**
 * Visible UI slots in stacking order with design-pixel boxes: the union of the rendered boxes
 * of each slot's elements, since slot hosts take no layout themselves (`display: contents`).
 */
function measureSlots(
  root: HTMLElement,
  ui: HTMLElement,
  viewport: import('@hoshigraph/core').Viewport,
): CaptureReport['slots'] {
  const origin = root.getBoundingClientRect()
  const slots: CaptureReport['slots'] = []
  for (const host of ui.querySelectorAll<HTMLElement>('[data-hg-slot]')) {
    let left = Infinity,
      top = Infinity,
      right = -Infinity,
      bottom = -Infinity
    for (const element of host.querySelectorAll('*')) {
      const style = getComputedStyle(element)
      if (style.visibility === 'hidden' || style.display === 'contents') continue
      const rect = element.getBoundingClientRect()
      if (rect.width === 0 || rect.height === 0) continue
      left = Math.min(left, rect.left)
      top = Math.min(top, rect.top)
      right = Math.max(right, rect.right)
      bottom = Math.max(bottom, rect.bottom)
    }
    if (left === Infinity) continue
    const a = toDesign(viewport, { x: left - origin.left, y: top - origin.top })
    const b = toDesign(viewport, { x: right - origin.left, y: bottom - origin.top })
    slots.push({
      slot: host.dataset.hgSlot ?? '',
      box: { x: a.x, y: a.y, w: b.x - a.x, h: b.y - a.y },
    })
  }
  return slots
}

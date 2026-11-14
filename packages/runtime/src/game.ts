import {
  computeViewport,
  createPluginHost,
  createRenderHost,
  isJsonValue,
  type JsonObject,
  type RenderFrame,
  Vm,
  type VmOptions,
} from '@hoshigraph/core'
import { Stage } from '@hoshigraph/stage'
import {
  createClock,
  defaultSlots,
  type SaveLoadProps,
  type SaveSlotInfo,
  type UiHost,
  UiRoot,
} from '@hoshigraph/ui-kit'
import { createElement } from 'react'
import { flushSync } from 'react-dom'
import { createRoot } from 'react-dom/client'
import { createAudioPlayer } from './audio'
import { createHowlerBackend } from './howler'
import { type GameInput, mapInput } from './input'
import { logicSettings, materializePreferences, validatePreference } from './preferences'
import { createIndexedDBStorage, type GlobalData } from './storage'
import type { GameHandle, StartGameOptions } from './types'

export async function startGame(options: StartGameOptions): Promise<GameHandle> {
  const { game, element, dev = false } = options
  const plugins = createPluginHost()
  for (const { definition, meta } of game.plugins) {
    const registered = plugins.register(definition, meta)
    if (!registered.ok)
      throw new Error(`Plugin ${definition.id}: ${JSON.stringify(registered.problem)}`)
    if (dev)
      for (const issue of registered.issues)
        console.warn(`Plugin ${definition.id}: ${JSON.stringify(issue)}`)
  }
  const runtime = plugins.runtime()
  const storage =
    options.storage ?? (await createIndexedDBStorage(game.game?.id ?? game.content.ir))
  let global: GlobalData | undefined
  try {
    global = await storage.global.get()
  } catch (error) {
    if (!options.storage) storage.close?.()
    throw error
  }
  const preferences = materializePreferences(runtime.settings, global?.preferences)
  const renderHost = createRenderHost({
    runtime,
    characters: game.definitions,
    dev,
    log: (entry) => {
      if (dev) console.warn(entry.message)
    },
  })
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
      motions: runtime.motions,
      warn: (message) => {
        if (dev) console.warn(message)
      },
    })
  } catch (error) {
    root.remove()
    if (!options.storage) storage.close?.()
    throw error
  }
  const uiElement = document.createElement('div')
  uiElement.style.cssText = 'position:absolute;inset:0;pointer-events:none'
  root.append(uiElement)
  const react = createRoot(uiElement),
    clock = createClock()
  const audio = createAudioPlayer(createHowlerBackend(), game.assets, (message) => {
    if (dev) console.warn(message)
  })
  const seed = crypto.getRandomValues(new Uint32Array(1))[0] ?? 0
  function vmOptions(): VmOptions {
    return {
      ...game,
      commands: runtime.commands,
      functions: runtime.functions,
      slices: runtime.slices,
      seed,
      dev,
      settings: logicSettings(runtime.settings, preferences),
      persistent: structuredClone(global?.persistent) as VmOptions['persistent'],
      read: global?.read,
      host: renderHost.hooks,
    }
  }
  let vm: Vm
  try {
    vm = Vm.start(vmOptions())
  } catch (error) {
    react.unmount()
    stage.destroy()
    audio.destroy()
    root.remove()
    if (!options.storage) storage.close?.()
    throw error
  }
  let destroyed = false,
    usable = true,
    restore = true,
    shellDirty = true,
    busy = false
  let mode: RenderFrame['mode'] = 'restore',
    screen: 'save' | 'load' | null = null
  let slots: SaveSlotInfo[] = Array.from({ length: 12 }, (_, index) => ({ index, summary: null }))
  let errorText: string | null = null,
    previousPanel = '',
    previousRevision = -1,
    uiGeneration = 0
  let viewport = computeViewport({ screen: { w: 1, h: 1 } })
  let fraction = 0
  let raf = 0,
    lastTime: number | undefined,
    persistenceTimer: ReturnType<typeof setTimeout> | undefined
  let lastPersistent = vm.persistent,
    lastRead = '',
    persistence: Promise<void> = Promise.resolve()
  function captureGlobal(): GlobalData {
    if (usable)
      global = {
        persistent: vm.persistent,
        read: vm.readIds(),
        preferences: structuredClone(preferences),
      }
    else
      global = {
        persistent: global?.persistent ?? { vars: {}, plays: {} },
        read: global?.read ?? [],
        preferences: structuredClone(preferences),
      }
    return structuredClone(global)
  }
  function flushGlobal(): Promise<void> {
    clearTimeout(persistenceTimer)
    persistenceTimer = undefined
    const value = captureGlobal()
    persistence = persistence
      .then(() => storage.global.put(value))
      .catch((error: unknown) => {
        if (!destroyed) {
          errorText = `Storage error: ${message(error)}`
          shellDirty = true
        }
      })
    return persistence
  }
  function scheduleGlobal(): void {
    // A bounded debounce also persists during continuous animation/commits.
    if (persistenceTimer === undefined)
      persistenceTimer = setTimeout(() => {
        void flushGlobal()
      }, 200)
  }
  function closeScreen(): void {
    screen = null
    errorText = null
    shellDirty = true
    root.focus()
  }
  async function openScreen(next: 'save' | 'load'): Promise<void> {
    if (busy || !usable) return
    screen = next
    shellDirty = true
    try {
      const stored = await storage.saves.list()
      if (destroyed || screen !== next) return
      slots = Array.from({ length: 12 }, (_, index) => ({
        index,
        summary: stored.find((s) => s.index === index)?.summary ?? null,
      }))
      shellDirty = true
    } catch (error) {
      errorText = `Storage error: ${message(error)}`
      shellDirty = true
    }
  }
  async function pick(index: number): Promise<void> {
    if (busy || screen === null || !usable) return
    busy = true
    const action = screen
    try {
      if (action === 'save') {
        const prompt = vm.prompt(),
          show = prompt?.prompt?.show
        const text =
          prompt?.prompt?.kind === 'say' &&
          show &&
          typeof show === 'object' &&
          !Array.isArray(show) &&
          typeof show.text === 'string'
            ? show.text
            : (vm.waiting()?.label ?? game.entry)
        await storage.saves.put(index, {
          save: vm.save(),
          summary: { text, time: new Date().toLocaleString() },
        })
      } else {
        const stored = await storage.saves.get(index)
        if (!stored || destroyed) return
        captureGlobal()
        vm.dispose()
        usable = false
        const loaded = Vm.load(vmOptions(), stored.save)
        if (loaded.kind === 'resumed') vm = loaded.vm
        else if (dev && loaded.restart) {
          console.warn('Save content changed:', loaded.report)
          vm = loaded.restart()
        } else
          throw new Error(`Save content changed; cannot resume. ${JSON.stringify(loaded.report)}`)
        usable = true
        restore = true
      }
      if (!destroyed) closeScreen()
    } catch (error) {
      if (!destroyed) {
        errorText = message(error)
        shellDirty = true
      }
    } finally {
      busy = false
    }
  }
  function rollback(): void {
    if (usable && !screen && !busy && vm.rollback()) {
      restore = true
      errorText = null
      shellDirty = true
    }
  }
  const host: UiHost = {
    clock,
    mode: () => mode,
    inline(command) {
      if (!usable || destroyed) return
      if (!isJsonValue(command.args)) throw new TypeError('Inline arguments must be JSON')
      renderHost.inline({ op: command.op, args: command.args as JsonObject }, vm.state.clock.tick)
    },
    actions: {
      save: () => {
        void openScreen('save')
      },
      load: () => {
        void openScreen('load')
      },
      rollback,
      canRollback: () => usable && !screen && vm.history.back > 0,
    },
  }
  const panel = document.createElement('div')
  panel.dataset.hgBlock = ''
  panel.style.cssText =
    'position:absolute;inset:0;z-index:10;display:none;align-items:center;justify-content:center;flex-direction:column;gap:16px;background:#111e;color:white;padding:24px;white-space:pre-wrap;overflow:auto'
  root.append(panel)
  function restart(): void {
    if (busy || destroyed) return
    captureGlobal()
    if (usable) vm.dispose()
    usable = false
    try {
      vm = Vm.start(vmOptions())
      usable = true
      restore = true
      closeScreen()
    } catch (error) {
      errorText = message(error)
      shellDirty = true
    }
  }
  function renderPanel(): void {
    const diagnostic = usable ? vm.diagnostic : undefined
    const content =
      errorText ??
      (diagnostic
        ? `${diagnostic.code}: ${diagnostic.message}\n${game.program.files[diagnostic.src.f] ?? '<unknown>'}:offset ${diagnostic.src.s}`
        : usable && vm.status === 'ended'
          ? 'END'
          : '')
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
    button.textContent = '从头开始'
    button.onclick = restart
    panel.append(button)
    if (usable && errorText) {
      const close = document.createElement('button')
      close.type = 'button'
      close.textContent = '返回'
      close.onclick = closeScreen
      panel.append(close)
    }
  }
  function resize(): void {
    const size = { w: Math.max(1, root.clientWidth), h: Math.max(1, root.clientHeight) }
    viewport = computeViewport({ screen: size, dpr: devicePixelRatio || 1 })
    stage.resize(viewport, size)
    shellDirty = true
  }
  const observer = new ResizeObserver(resize)
  observer.observe(root)
  resize()
  function frame(time: number): void {
    if (destroyed) return
    const dt = lastTime === undefined ? 0 : Math.min(100, Math.max(0, time - lastTime))
    lastTime = time
    if (usable) {
      // Render restored state before allowing timers or queued input to advance it.
      if (!restore && !screen && !errorText && !busy) {
        const elapsed = dt + fraction
        const ticks = Math.floor(elapsed)
        fraction = elapsed - ticks
        vm.advance(ticks)
      } else fraction = 0
      mode = restore ? 'restore' : 'live'
      if (restore) uiGeneration++
      const frame = renderHost.frame(vm, mode)
      // Commit React synchronously so mode() stays tied to this frame, including effects.
      flushSync(() => {
        clock.set(frame.now)
        stage.render(frame)
        if (frame.revision !== previousRevision || shellDirty || restore) {
          const shell: { key: string; slot: string; props: unknown }[] = [
            { key: 'quickmenu', slot: 'hud.quickmenu', props: {} },
          ]
          if (screen) {
            const props: SaveLoadProps = {
              mode: screen,
              slots,
              pick: (index) => {
                void pick(index)
              },
              close: closeScreen,
            }
            shell.push({ key: 'saveload', slot: 'system.saveload', props })
          }
          react.render(
            createElement(UiRoot, {
              key: uiGeneration,
              host,
              viewport,
              mounted: frame.ui,
              shell,
              slots: { ...defaultSlots, ...options.slots },
            }),
          )
        }
      })
      audio.sync(frame, preferences)
      previousRevision = frame.revision
      shellDirty = false
      restore = false
      const read = JSON.stringify(vm.readIds())
      if (vm.persistent !== lastPersistent || read !== lastRead) {
        lastPersistent = vm.persistent
        lastRead = read
        scheduleGlobal()
      }
    }
    renderPanel()
    raf = requestAnimationFrame(frame)
  }
  function input(event: GameInput, original: Event): void {
    audio.unlock()
    if (!usable || busy || errorText) {
      if (event.kind === 'key' && event.key === 'Escape' && usable) closeScreen()
      return
    }
    const decision = mapInput(event, {
      prompt: vm.prompt()?.prompt ?? null,
      system: screen !== null,
      ...vm.history,
    })
    if (!decision) return
    original.preventDefault()
    if (decision.kind === 'close') closeScreen()
    else if (decision.kind === 'rollback') rollback()
    else if (decision.kind === 'rollforward') {
      if (vm.rollforward()) restore = true
    } else if (decision.kind === 'input') vm.input(decision.input)
  }
  const blocked = (event: Event): boolean =>
    event.target instanceof Element &&
    !!event.target.closest('button,a,input,textarea,select,[contenteditable],[data-hg-block]')
  const click = (event: MouseEvent): void => {
    if (!blocked(event)) root.focus()
    input({ kind: 'click', button: event.button, blocked: blocked(event) }, event)
  }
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
    void flushGlobal()
  }
  root.addEventListener('pointerdown', unlock, true)
  document.addEventListener('keydown', key)
  root.addEventListener('click', click)
  root.addEventListener('wheel', wheel, { passive: false })
  window.addEventListener('pagehide', pagehide)
  root.focus()
  scheduleGlobal()
  raf = requestAnimationFrame(frame)
  return {
    vm: () => vm,
    setPreference(name, value) {
      if (destroyed) throw new Error('Game has been destroyed')
      validatePreference(runtime.settings, name, value)
      preferences[name] = structuredClone(value)
      if (runtime.settings[name]?.logic && usable) vm.input({ kind: 'setting', name, value })
      shellDirty = true
      scheduleGlobal()
    },
    destroy() {
      if (destroyed) return
      const saved = flushGlobal()
      destroyed = true
      cancelAnimationFrame(raf)
      observer.disconnect()
      root.removeEventListener('pointerdown', unlock, true)
      document.removeEventListener('keydown', key)
      root.removeEventListener('click', click)
      root.removeEventListener('wheel', wheel)
      window.removeEventListener('pagehide', pagehide)
      react.unmount()
      if (usable) vm.dispose()
      audio.destroy()
      stage.destroy()
      root.remove()
      if (!options.storage) void saved.finally(() => storage.close?.())
    },
  }
}

function message(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

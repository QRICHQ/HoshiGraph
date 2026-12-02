/**
 * Development debug overlay (D175–D179). Only the dev server's entry imports this package, so a
 * production build never contains it.
 */
import type { GameHandle } from '@hoshigraph/runtime'
import { createElement } from 'react'
import { createRoot } from 'react-dom/client'
import { Devtools, type Prefs } from './Devtools'
import type { Rect } from './layout'
import { STYLES } from './styles'

export { DEVICES, type Device, frameRect, type Rect } from './layout'
export { kindOf, parseValue } from './values'

const STORAGE_KEY = 'hoshi-devtools'

export interface DevtoolsOptions {
  handle: GameHandle
  /** The element the game was started in; the overlay positions it inside the device frame. */
  element: HTMLElement
  /** Absolute project root, used to open source files in the local editor. */
  root: string
}

/** Attaches the overlay and returns a function that removes it and restores the element. */
export function attachDevtools({ handle, element, root }: DevtoolsOptions): () => void {
  const shell = handle.dev()
  shell.externalErrors(true)
  const previousStyle = element.getAttribute('style')
  const host = document.createElement('div')
  host.dataset.hoshiDevtools = ''
  document.body.append(host)
  const shadow = host.attachShadow({ mode: 'open' })
  const style = document.createElement('style')
  style.textContent = STYLES
  const mount = document.createElement('div')
  shadow.append(style, mount)
  const place = (frame: Rect & { scale: number }): void => {
    Object.assign(element.style, {
      position: 'fixed',
      left: `${frame.x}px`,
      top: `${frame.y}px`,
      width: `${frame.w}px`,
      height: `${frame.h}px`,
      transform: frame.scale < 1 ? `scale(${frame.scale})` : '',
      transformOrigin: '0 0',
    })
  }
  // Only the fullscreen element's subtree is visible in fullscreen; keep the overlay inside it.
  const fullscreen = (): void => {
    const target = document.fullscreenElement
    ;(target instanceof HTMLElement && target !== host ? target : document.body).append(host)
  }
  document.addEventListener('fullscreenchange', fullscreen)
  const react = createRoot(mount)
  react.render(
    createElement(Devtools, {
      debug: handle.debug(),
      shell,
      root,
      place,
      prefs: loadPrefs(),
      savePrefs,
    }),
  )
  return () => {
    document.removeEventListener('fullscreenchange', fullscreen)
    shell.externalErrors(false)
    react.unmount()
    shell.setInsets(null)
    host.remove()
    if (previousStyle === null) element.removeAttribute('style')
    else element.setAttribute('style', previousStyle)
  }
}

function loadPrefs(): Prefs {
  try {
    const saved = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? 'null') as Partial<Prefs> | null
    return { open: false, tab: 'where', device: 'free', safe: false, ...saved }
  } catch {
    return { open: false, tab: 'where', device: 'free', safe: false }
  }
}
function savePrefs(prefs: Prefs): void {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(prefs))
  } catch {
    // Storage may be unavailable (private mode); the overlay works without it.
  }
}

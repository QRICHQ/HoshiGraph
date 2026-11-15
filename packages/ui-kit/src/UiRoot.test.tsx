import { computeViewport } from '@hoshigraph/core'
import { renderToStaticMarkup } from 'react-dom/server'
import { expect, it } from 'vitest'
import { createClock } from './clock'
import type { UiHost } from './host'
import { UiRoot } from './UiRoot'

const host: UiHost = {
  clock: createClock(),
  mode: () => 'live',
  inline: () => {},
  actions: {
    save() {},
    load() {},
    rollback() {},
    canRollback: () => false,
    backlog() {},
    playMode: () => null,
    toggle() {},
  },
}
const Box = ({ name }: { name: string }) => <button type="button">{name}</button>
const slots = { 'dialog.choice': Box, 'system.menu': Box, 'system.confirm': Box }

it('makes everything beneath the topmost system screen inert', () => {
  const html = renderToStaticMarkup(
    <UiRoot
      host={host}
      viewport={computeViewport({ screen: { w: 1920, h: 1080 } })}
      mounted={[{ instance: 'i', slot: 'dialog.choice', props: { name: 'option' } }]}
      shell={[
        { key: 'menu', slot: 'system.menu', props: { name: 'menu' } },
        { key: 'confirm', slot: 'system.confirm', props: { name: 'confirm' } },
      ]}
      slots={slots}
    />,
  )
  const inert = (text: string) =>
    new RegExp(`inert=""[^<]*>(<div[^>]*>)?<button[^>]*>${text}<`).test(html)
  expect(inert('option')).toBe(true)
  expect(inert('menu')).toBe(true)
  expect(inert('confirm')).toBe(false)
  // Without system screens nothing is inert.
  const plain = renderToStaticMarkup(
    <UiRoot
      host={host}
      viewport={computeViewport({ screen: { w: 1920, h: 1080 } })}
      mounted={[{ instance: 'i', slot: 'dialog.choice', props: { name: 'option' } }]}
      slots={slots}
    />,
  )
  expect(plain).not.toContain('inert')
})

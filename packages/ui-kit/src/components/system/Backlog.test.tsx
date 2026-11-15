import { renderToStaticMarkup } from 'react-dom/server'
import { expect, it } from 'vitest'
import { Backlog } from './Backlog'

const choose = (item: string) => ({ kind: 'choice', item })

it('renders std-vn prompts and marks the picked option and the current entry', () => {
  const html = renderToStaticMarkup(
    <Backlog
      entries={[
        {
          kind: 'say',
          show: { speaker: '日菜', character: 'hina', text: '请问，' },
          options: [],
          input: { kind: 'action', name: 'advance' },
        },
        {
          kind: 'input',
          show: { prompt: '你的名字是？', default: '悠' },
          options: [],
          input: { kind: 'text', value: '' },
        },
        {
          kind: 'choice',
          show: {},
          options: [
            { label: '带伞', input: choose('a') },
            { label: '不带', input: choose('b') },
          ],
          // Same input with another key order (a replaced producer) still counts as picked.
          input: { item: 'b', kind: 'choice' },
        },
        { kind: 'custom', show: { text: '自定义' }, options: [], input: null },
      ]}
      jump={() => {}}
      close={() => {}}
    />,
  )
  expect(html).toContain('<span class="hg-backlog-speaker">日菜</span>')
  // An empty answer took the default (D145).
  expect(html).toContain('<span class="hg-backlog-answer">悠</span>')
  expect(html).toContain('<li>带伞</li><li data-picked="">不带</li>')
  expect(html).toMatch(
    /data-kind="custom" data-current=""[^>]*><span class="hg-backlog-text">自定义</,
  )
})

it('says so when there is no history yet', () => {
  const html = renderToStaticMarkup(<Backlog entries={[]} jump={() => {}} close={() => {}} />)
  expect(html).toContain('还没有记录')
})

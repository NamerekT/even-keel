// @vitest-environment happy-dom
import { act, createElement } from 'react'
import { createRoot } from 'react-dom/client'
import { expect, it, vi } from 'vitest'
import type { TaskCard } from '../../../src/tracker/card.js'
import { useCardMarkdown } from './CardText.js'

vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)

const url = '/api/tasks/ABC-1/files/0123abcd'
const text = `See ABC-2.\n\n![photo](${url})\n\nBelow.`

// Every state event brings a new state object, a new attachments array and often a new onOpen: none of them is a change.
const freshState = () => ({ taskPrefixes: { own: 'ABC' }, config: { feeds: {} } })
const freshFiles = (): TaskCard['attachments'] => [{ name: 'photo.png', url, size: 1 } as TaskCard['attachments'][number]]

function Probe({ onOpen }: { onOpen: (task: string) => void }) {
  return useCardMarkdown(freshState(), onOpen, freshFiles()).render(text)
}

it('keeps the picture of a description the same node across state events', async () => {
  const host = document.createElement('div')
  const root = createRoot(host)
  try {
    await act(async () => root.render(createElement(Probe, { onOpen: vi.fn() })))
    const picture = host.querySelector('img')
    expect(picture?.getAttribute('src')).toBe(url)
    for (let event = 0; event < 3; event++) {
      await act(async () => root.render(createElement(Probe, { onOpen: vi.fn() })))
    }
    expect(host.querySelector('img')).toBe(picture)
  } finally {
    await act(async () => root.unmount())
  }
})

it('opens a task through the latest onOpen after a re-render', async () => {
  const host = document.createElement('div')
  const root = createRoot(host)
  const first = vi.fn()
  const latest = vi.fn()
  try {
    await act(async () => root.render(createElement(Probe, { onOpen: first })))
    await act(async () => root.render(createElement(Probe, { onOpen: latest })))
    host.querySelector<HTMLButtonElement>('button.task-card__inline-ref')?.click()
    expect(first).not.toHaveBeenCalled()
    expect(latest).toHaveBeenCalledWith('ABC-2')
  } finally {
    await act(async () => root.unmount())
  }
})

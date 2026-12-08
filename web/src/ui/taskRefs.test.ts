// @vitest-environment happy-dom
import { act, createElement, type ReactNode } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { SessionMarkdown } from './SessionMarkdown.js'
import { RefText, TaskRefsContext, type TaskRefs } from './taskRefs.js'

vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)

const mounted: (() => Promise<void>)[] = []
afterEach(async () => {
  for (const unmount of mounted.splice(0)) await unmount()
})

/** ABC and EXT are prefixes of Even Keel's projects; ABC-999999 names no task. */
function refs(): TaskRefs & { opened: string[]; wanted: string[] } {
  const opened: string[] = []
  const wanted: string[] = []
  return {
    prefixes: new Set(['ABC', 'EXT']),
    known: (task) => task !== 'ABC-999999',
    want: (tasks) => void wanted.push(...tasks),
    open: (task) => void opened.push(task),
    opened,
    wanted,
  }
}

async function render(element: (props: { text: string }) => ReactNode, props: { text: string }, value: TaskRefs | null) {
  const host = document.createElement('div')
  const root = createRoot(host)
  await act(async () => root.render(createElement(TaskRefsContext.Provider, { value }, createElement(element, props))))
  mounted.push(() => act(async () => root.unmount()))
  return host
}

const buttons = (host: HTMLElement) => [...host.querySelectorAll<HTMLElement>('.task-ref')]

describe('task keys in a chat feed (BTN-2027)', () => {
  it('makes the keys of known tasks buttons that open the card, the rest stays text', async () => {
    const value = refs()
    const host = await render(SessionMarkdown, { text: 'See ABC-1, (EXT-2), `ABC-3`, BTM-4 and ABC-999999.' }, value)
    expect(host.textContent).toBe('See ABC-1, (EXT-2), ABC-3, BTM-4 and ABC-999999.')
    expect(buttons(host).map((button) => [button.tagName, button.textContent])).toEqual([['BUTTON', 'ABC-1'], ['BUTTON', 'EXT-2'], ['BUTTON', 'ABC-3']])
    for (const button of buttons(host)) button.click()
    expect(value.opened).toEqual(['ABC-1', 'EXT-2', 'ABC-3'])
    expect(value.wanted).toEqual(['ABC-1', 'EXT-2', 'ABC-3', 'ABC-999999'])
  })

  it('leaves code blocks, longer inline code and links with their own text as they are', async () => {
    const text = ['```\nABC-1\n```', '`see ABC-2`', '[see ABC-3](https://example.com/a) and https://example.com/ABC-4'].join('\n\n')
    const host = await render(SessionMarkdown, { text }, refs())
    expect(buttons(host)).toEqual([])
    expect(host.querySelector('a')?.getAttribute('href')).toBe('https://example.com/a')
  })

  it('opens the card from a link whose whole text is a known key; a modified click and an unknown key keep the address', async () => {
    const value = refs()
    const text = '[ABC-5](https://example.com/five) [ABC-999999](https://example.com/none) [ABC-6](ABC-6)'
    const host = await render(SessionMarkdown, { text }, value)
    const [link, local] = buttons(host)
    expect(link!.tagName).toBe('A')
    expect(link!.getAttribute('href')).toBe('https://example.com/five')
    expect(local!.tagName).toBe('BUTTON')
    link!.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, ctrlKey: true }))
    expect(value.opened).toEqual([])
    const plain = new MouseEvent('click', { bubbles: true, cancelable: true })
    link!.dispatchEvent(plain)
    expect(plain.defaultPrevented).toBe(true)
    local!.click()
    expect(value.opened).toEqual(['ABC-5', 'ABC-6'])
    const none = [...host.querySelectorAll('a')].find((each) => each.textContent === 'ABC-999999')
    expect(none?.className).toBe('')
    expect(none?.getAttribute('href')).toBe('https://example.com/none')
  })

  it('makes the keys of the user\'s own message buttons too', async () => {
    const value = refs()
    const host = await render(RefText, { text: 'Look at ABC-7 and BTM-8' }, value)
    expect(host.textContent).toBe('Look at ABC-7 and BTM-8')
    expect(buttons(host).map((button) => button.textContent)).toEqual(['ABC-7'])
  })

  it('keeps every key text without a provider: a feed with no card to open', async () => {
    const host = await render(SessionMarkdown, { text: 'See ABC-1 and [ABC-2](https://example.com)' }, null)
    expect(buttons(host)).toEqual([])
    expect(host.querySelector('a')?.getAttribute('href')).toBe('https://example.com')
  })
})

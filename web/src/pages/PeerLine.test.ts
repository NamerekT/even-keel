// @vitest-environment happy-dom
import { act, createElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { FeedLine, PeerNote } from '../../../src/sessions/feed.js'
import { PeerLine } from './PeerLine.js'

vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)

let root: Root
let host: HTMLElement

beforeEach(() => {
  vi.stubGlobal('matchMedia', () => ({ matches: false, addEventListener() {}, removeEventListener() {} }))
  host = document.createElement('div')
  document.body.append(host)
  root = createRoot(host)
})
afterEach(async () => {
  await act(async () => root.unmount())
  host.remove()
})

const LONG = `First words.\n\n- a **point**\n- another\n\n${'Much more text. '.repeat(60)}`
const show = (peer: PeerNote, text = '', failure?: string) => {
  const line: FeedLine = { at: '2026-01-01T12:00:00Z', kind: peer.way === 'to' ? 'tool' : 'peer', text, peer }
  return act(async () => root.render(createElement(PeerLine, { line, peer, failure })))
}
const toggle = () => host.querySelector<HTMLButtonElement>('button[aria-expanded]')
const press = () => act(async () => toggle()!.click())

describe('PeerLine (BTN-2216)', () => {
  it('is one row with the sender and the start of a long message, its body not there', async () => {
    await show({ way: 'from', name: 'Docs' }, LONG)
    expect(host.querySelector('.peer__who')?.textContent).toBe('From session “Docs”')
    const start = host.querySelector('.peer__start')!.textContent!
    expect(start.startsWith('First words. - a')).toBe(true)
    expect(start.length).toBeLessThanOrEqual(300)
    expect(toggle()!.getAttribute('aria-expanded')).toBe('false')
    expect(host.querySelector('.markdown')).toBeNull()
  })

  it('starts with plain words, the markup left out', async () => {
    await show({ way: 'from' }, '## Order\n\n**Take** `dev` first, `a_b` and 2 * 3 stay.\n\n```ts\nrun()\n```')
    expect(host.querySelector('.peer__start')?.textContent).toBe('Order Take dev first, a_b and 2 * 3 stay. run()')
  })

  it('opens into the whole message with its markup, without the start above it, and folds again', async () => {
    await show({ way: 'from', name: 'Docs' }, LONG)
    await press()
    expect(host.querySelectorAll('.markdown li')).toHaveLength(2)
    expect(host.querySelector('.markdown strong')?.textContent).toBe('point')
    expect(host.querySelector('.peer__start')).toBeNull()
    await press()
    expect(toggle()!.getAttribute('aria-expanded')).toBe('false')
    expect(host.querySelector('.peer__start')).not.toBeNull()
  })

  it('shows a sent message by its own words, never by the call', async () => {
    await show({ way: 'to', message: 'Taken.' }, 'SendMessage Taken.')
    expect(host.querySelector('.peer__who')?.textContent).toBe('To another session')
    expect(host.querySelector('.peer__start')?.textContent).toBe('Taken.')
    expect(host.querySelector('.peer__failed')).toBeNull()
  })

  it('marks a message that was not sent and tells why inside', async () => {
    await show({ way: 'to', name: 'Docs', message: 'Taken.' }, '', 'No such session')
    expect(host.querySelector('.peer__failed')).not.toBeNull()
    await press()
    expect(host.querySelector('.peer__error')?.textContent).toBe('No such session')
  })

  it('says a session ended its turn in a row that opens nothing', async () => {
    await show({ way: 'idle', name: 'Docs' })
    expect(host.textContent).toBe('Session “Docs” ended its turn')
    expect(toggle()).toBeNull()
  })
})

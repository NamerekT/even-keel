// @vitest-environment happy-dom
import { act, createElement, type ReactNode } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { MemoryRouter, useLocation } from 'react-router'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { notice } from '../../../src/notice/notice.js'
import type { ChainBlock } from '../state.js'
import { STEP_MS } from '../ui/motion.js'
import { Tipped } from '../ui/Tipped.js'
import { Block } from './ChainRow.js'

vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
Object.defineProperties(HTMLElement.prototype, {
  showPopover: { configurable: true, value() {} },
  hidePopover: { configurable: true, value() {} },
})
vi.mock('../live/context.js', () => ({ useLive: () => ({ state: null, command: vi.fn() }), useLivePart: (select: (state: null) => unknown) => select(null) }))
vi.mock('./sessionStatus.js', () => ({ rowAction: () => ({ text: 'Read src/index.ts' }), lampLabel: () => 'working' }))
vi.mock('./ActionScreen.js', () => ({ ActionScreen: () => createElement('div', { className: 'block__action' }, 'Read src/index.ts') }))
// The meter as the row lays it out: the field with the action, the percent at the end under its tip.
vi.mock('../ui/BlockMetrics.js', () => ({
  CacheRing: () => null,
  ActionMeter: ({ children, closing }: { children: ReactNode; closing?: boolean }) =>
    createElement(
      'div',
      { className: closing === true ? 'block__now block__now--closing' : 'block__now' },
      children,
      createElement('div', { className: 'block__now-side' }, createElement(Tipped, { tip: '42%', children: createElement('span', { className: 'block__now-value' }, '42%') })),
    ),
}))

let root: Root
let host: HTMLElement
let hash = ''
const onCard = vi.fn()
const onReady = vi.fn()
const onUnready = vi.fn()

function Probe() {
  hash = useLocation().hash
  return null
}

const session = { lamp: 'working', contextTokens: 84_000, contextWindow: 200_000 } as unknown as ChainBlock['session']

function chainBlock(patch: Partial<ChainBlock> = {}): ChainBlock {
  return {
    id: 'ABC-7',
    title: 'Sort the inbox',
    status: 'In Progress',
    stage: 'InProgress',
    lamp: 'working',
    open: true,
    locked: false,
    blockedBy: [],
    milestone: null,
    after: [],
    current: true,
    skipped: false,
    question: false,
    priority: 'medium',
    estimate: null,
    parent: null,
    labels: [],
    run: null,
    session,
    sessions: [],
    limit: null,
    start: null,
    subtasks: { closed: 1, total: 3 },
    ...patch,
  } as ChainBlock
}

async function render(block: ChainBlock, extra: { ready?: boolean; refused?: boolean; still?: boolean } = {}) {
  const props = {
    project: 'p-1',
    block,
    search: undefined,
    number: 1,
    waits: [],
    links: { blockers: [], dependents: [] },
    scale: 'window',
    tier: 'lead',
    rails: [],
    kin: false,
    marks: new Map(),
    grouped: null,
    still: extra.still ?? true,
    focused: false,
    movable: false,
    relation: null,
    dropped: false,
    arrival: null,
    offset: undefined,
    onHover: () => {},
    onDismiss: undefined,
    onReassign: undefined,
    ready: extra.ready === true ? { refused: extra.refused === true ? notice('chain.limitsUnread', { account: 'john@example.com' }) : null } : null,
    onReady: extra.refused === true ? undefined : onReady,
    onAim: undefined,
    onUnready: extra.ready === true ? null : onUnready,
    onCard,
  } as unknown as Parameters<typeof Block>[0]
  await act(async () =>
    root.render(createElement(MemoryRouter, null, createElement(Probe), createElement('ul', null, createElement(Block, props)))),
  )
}

const row = () => host.querySelector<HTMLElement>('li.block')!
const part = (selector: string) => {
  const found = row().querySelector<HTMLElement | SVGElement>(selector)
  if (found === null) throw new Error(`no ${selector} in the row`)
  return found
}

async function press(target: Element, point: { x: number; y: number } = { x: 0, y: 0 }) {
  await act(async () => target.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, clientX: point.x, clientY: point.y })))
}

beforeEach(() => {
  vi.stubGlobal('matchMedia', () => ({ matches: false, addEventListener() {}, removeEventListener() {} }))
  host = document.body.appendChild(document.createElement('div'))
  root = createRoot(host)
  hash = ''
})

afterEach(async () => {
  await act(async () => root.unmount())
  window.getSelection()?.removeAllRanges()
  document.body.replaceChildren()
  vi.clearAllMocks()
})

describe('a press on a chain row (BTN-1915)', () => {
  it.each([
    ['the output frame', '.block__now'],
    ['the context percent', '.block__now-value'],
    ['the side of the meter', '.block__now-side'],
    ['the action text', '.block__action'],
    ['the title', '.block__title'],
    ['the lamp', '.lamp'],
    ['the side column', '.block__side'],
  ])('on %s opens the session panel', async (_name, selector) => {
    await render(chainBlock())
    await press(part(selector))
    expect(hash).toBe('#ABC-7')
  })

  it('on the empty room of the row opens the session panel', async () => {
    await render(chainBlock())
    await press(row())
    expect(hash).toBe('#ABC-7')
  })

  it('on the key opens the session panel once, not passed back to the key', async () => {
    await render(chainBlock())
    const key = part('.block__key')
    const clicks = vi.fn()
    key.addEventListener('click', clicks)
    await press(key)
    expect(hash).toBe('#ABC-7')
    expect(clicks).toHaveBeenCalledTimes(1)
  })

  it('on "Out of the chain" takes the task out and opens nothing', async () => {
    await render(chainBlock())
    await press(part('.block__unready svg'))
    expect(onUnready).toHaveBeenCalledTimes(1)
    expect(hash).toBe('')
  })

  it('on "Into Todo" moves the task and opens nothing', async () => {
    await render(chainBlock({ current: false, session: null, lamp: 'ahead' }), { ready: true })
    await press(part('.block__ready'))
    expect(onReady).toHaveBeenCalledTimes(1)
    expect(hash).toBe('')
  })

  it('on a disabled "Into Todo" or its icon opens nothing', async () => {
    await render(chainBlock({ current: false, session: null, lamp: 'ahead' }), { ready: true, refused: true })
    const button = part('.block__ready') as HTMLButtonElement
    expect(button.disabled).toBe(true)
    await press(part('.block__ready svg'))
    expect(hash).toBe('')
  })

  it("passed to the row from a disabled button's place opens nothing", async () => {
    await render(chainBlock({ current: false, session: null, lamp: 'ahead' }), { ready: true, refused: true })
    const button = part('.block__ready') as HTMLButtonElement
    button.getBoundingClientRect = () => ({ left: 10, top: 10, right: 32, bottom: 32, width: 22, height: 22, x: 10, y: 10, toJSON() {} })
    await press(row(), { x: 20, y: 20 })
    expect(hash).toBe('')
    await press(row(), { x: 200, y: 20 })
    expect(hash).toBe('#ABC-7')
  })

  it('on the subtasks count opens the session panel: it only tells (BTN-2110)', async () => {
    await render(chainBlock())
    await press(part('.block__subtasks'))
    expect(hash).toBe('#ABC-7')
  })

  it.each<[string, Partial<ChainBlock>]>([
    ['a machine wait', { pinWait: { why: 'gone', machines: ['Laptop'] } }],
    ['a session that asked for another machine and stays (BTN-2513)', { stays: notice('chain.staysWork', { task: 'ABC-7', to: 'Windows' }) }],
  ])('on the chip of %s opens only the card', async (_what, patch) => {
    await render(chainBlock(patch))
    await press(part('.block__pin'))
    expect(hash).toBe('')
    expect(onCard).toHaveBeenCalledTimes(1)
  })

  it('that ends a text selection in the row opens nothing', async () => {
    await render(chainBlock())
    const title = part('.block__title')
    const range = document.createRange()
    range.setStart(title.firstChild!, 0)
    range.setEnd(title.firstChild!, 4)
    window.getSelection()!.addRange(range)
    await press(title)
    expect(hash).toBe('')
  })

  it('of a locked blocker opens its card from anywhere on the row, once', async () => {
    await render(chainBlock({ locked: true, current: false, session: null, lamp: 'ahead', subtasks: undefined }))
    await press(part('.block__title'))
    expect(onCard).toHaveBeenCalledWith('ABC-7')
    await press(part('.block__key'))
    expect(onCard).toHaveBeenCalledTimes(2)
    expect(hash).toBe('')
  })
})

describe('the second line of a lead row', () => {
  const finished = { ...session, lamp: 'finished' } as ChainBlock['session']
  const hold = { at: '2026-01-01T10:00:00.000Z', account: 'john@example.com', resetsAt: '2026-01-01T14:59:00.000Z', lastReplyAt: null, then: 'resume' as const, acted: null }

  it('opens for a session Even Keel stopped for a limit its lane waits out (BTN-1936)', async () => {
    await render(chainBlock({ lamp: 'limit', session: finished, limit: hold }))
    expect(row().classList).toContain('block--acting')
    expect(row().querySelector('.block__now')).not.toBeNull()
  })

  it('stays closed for a session that finished with no limit to wait out', async () => {
    await render(chainBlock({ lamp: 'stopped', session: finished, limit: null }))
    expect(row().querySelector('.block__now')).toBeNull()
  })

  it('folds away as the session stops working, and its row holds its room till then (BTN-2232)', async () => {
    vi.useFakeTimers()
    await render(chainBlock(), { still: false })
    await render(chainBlock({ lamp: 'stopped', session: finished }), { still: false })
    expect(row().classList).toContain('block--acting')
    expect(row().querySelector('.block__now--closing')).not.toBeNull()
    await act(async () => vi.advanceTimersByTime(STEP_MS))
    expect(row().classList).not.toContain('block--acting')
    expect(row().querySelector('.block__now')).toBeNull()
    vi.useRealTimers()
  })

  it('opens again at once when the session goes on while the field folds', async () => {
    await render(chainBlock(), { still: false })
    await render(chainBlock({ lamp: 'stopped', session: finished }), { still: false })
    await render(chainBlock(), { still: false })
    expect(row().querySelectorAll('.block__now')).toHaveLength(1)
    expect(row().querySelector('.block__now--closing')).toBeNull()
  })

  it('goes at once in the render that switches the view', async () => {
    await render(chainBlock(), { still: false })
    await render(chainBlock({ lamp: 'stopped', session: finished }), { still: true })
    expect(row().querySelector('.block__now')).toBeNull()
  })
})

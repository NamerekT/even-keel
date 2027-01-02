// @vitest-environment happy-dom
import { act, createElement, type ReactElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { MemoryRouter, useLocation } from 'react-router'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { DEFAULT_LEAK_NORMS, type LeakId, type LeaksQuery, type LoadKind } from '../../../src/stats/leaks.js'
import { t } from '../i18n/index.js'
import { PromptCopiedToast } from '../layout/PromptCopiedToast.js'
import type { LiveSource } from '../live/connection.js'
import { LiveProvider } from '../live/context.js'
import { createFakeSource } from '../live/fake.js'
import { fakeLeaks, fakeLeaksInventory } from '../live/fakeLeaks.js'
import { manyLeaks, manyLeaksInventory } from '../live/fakeLeaksMany.js'
import { projectPath } from '../projectLookup.js'
import { promptCopied } from '../promptCopied.js'
import { FindingModal } from './FindingModal.js'
import { findingRows } from './findings.js'
import { UnusedModal } from './UnusedModal.js'

vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)

const source = createFakeSource('?delay=0')
const query: LeaksQuery = { scope: 'all', account: null, tz: 'UTC', from: '2026-11-01', to: '2026-11-30', project: 'id-abc' }
const answer = fakeLeaks(null, query, 'ABC', DEFAULT_LEAK_NORMS)
const told = fakeLeaksInventory(null, 'ABC', DEFAULT_LEAK_NORMS, [])
const few = answer.state === 'ok' ? answer.data : (undefined as never)
const files = told.state === 'ok' ? told.data : (undefined as never)

let root: Root
let place = ''
const closed = vi.fn<() => void>()
const norm = vi.fn<() => void>()
const unused = vi.fn<(load: LoadKind) => void>()
const written = vi.fn<(text: string) => Promise<void>>()

function Place() {
  place = useLocation().pathname
  return null
}

const step = async (run: () => void = () => {}) => {
  await act(async () => run())
  await act(async () => void (await new Promise((resolve) => setTimeout(resolve, 5))))
}

async function mount(modal: ReactElement, live: LiveSource = source) {
  root = createRoot(document.body.appendChild(document.createElement('div')))
  const page = createElement(MemoryRouter, { initialEntries: ['/leaks'] }, modal, createElement(PromptCopiedToast), createElement(Place))
  await step(() => root.render(createElement(LiveProvider, { source: live, children: page })))
}

async function open(id: LeakId, many = false) {
  const [leaks, inventory] = many ? [manyLeaks(few), manyLeaksInventory(files)] : [few, files]
  const row = findingRows(leaks, inventory).find((each) => each.id === id)!
  await mount(
    createElement(FindingModal, { row, query, leaks, inventory, project: 'Shop', projectId: 'id-abc', period: 'November', names: {}, onUnused: unused, onNorm: norm, onClose: closed }),
  )
}

const one = <T extends HTMLElement = HTMLElement>(selector: string) => document.querySelector<T>(selector)!
const all = (selector: string) => [...document.querySelectorAll<HTMLElement>(selector)]
const press = (selector: string) => step(() => one(selector).click())
const button = (text: string, within = '.finding') => all(`${within} button`).find((each) => each.textContent === text) as HTMLButtonElement

beforeEach(() => {
  vi.stubGlobal('matchMedia', () => ({ matches: false, addEventListener() {}, removeEventListener() {} }))
  written.mockResolvedValue(undefined)
  Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: written } })
})

afterEach(async () => {
  await act(async () => root.unmount())
  promptCopied.hide()
  document.body.innerHTML = ''
  vi.clearAllMocks()
})

describe('the list of a finding', () => {
  it('opens on the worst row, and another row takes its place at the right', async () => {
    await open('heavy')
    expect(one('.finding__name').textContent).toBe('npm test')
    await step(() => all('.finding__row')[1]!.click())
    expect([one('.finding__name').textContent, one('.finding__row[aria-current="true"]').textContent]).toEqual(['npm run build', expect.stringContaining('npm run build')])
  })

  it('shows a portion at a time and at its end says how many are not listed', async () => {
    await open('loops', true)
    expect(all('.finding__row')).toHaveLength(16)
    expect(one('.finding__list .list-foot__more').textContent).toBe(t.listFoot.more(14))
    expect(one('.finding__beyond')).toBeNull()
    await press('.finding__list .list-foot__more')
    expect(all('.finding__row')).toHaveLength(30)
    expect(one('.finding__beyond').textContent).toBe(t.leaks.window.beyond(7))
    await press('.finding__list .list-foot__collapse')
    expect(all('.finding__row')).toHaveLength(16)
  })

  it('leads from the servers of the start to the barely used ones, and to the norm', async () => {
    await open('start')
    await press('.finding__go')
    expect(unused).toHaveBeenCalledWith('mcp')
    await press('.finding__norm')
    expect(norm).toHaveBeenCalledOnce()
  })
})

describe('"Copy the prompt and go to the project"', () => {
  it('copies the prompt, closes the window, opens the project and says there what to do next', async () => {
    await open('heavy')
    await press('.finding__copy')
    expect(written.mock.calls[0]![0]).toMatch(/^Leaks of the project Shop, the finding "Heavy tool answers"\.\n[^]*- npm test: 42 times/)
    expect([closed.mock.calls.length, place]).toEqual([1, projectPath('id-abc')])
    expect(one('.toasts, .toast-list').textContent).toContain(t.leaks.window.copied.title)
    expect(document.body.textContent).toContain(t.leaks.window.copied.body)
  })

  it.each([
    ['the browser refuses', () => written.mockRejectedValue(new Error('denied'))],
    ['the page has no clipboard', () => Object.defineProperty(navigator, 'clipboard', { configurable: true, value: undefined })],
  ])('stays and shows the prompt to be copied by hand when %s', async (_case, refuse) => {
    refuse()
    await open('heavy')
    await press('.finding__copy')
    expect([closed.mock.calls.length, place, promptCopied.get()]).toEqual([0, '/leaks', 0])
    const text = one<HTMLTextAreaElement>('.finding__prompt')
    expect(text.value).toContain('- npm test: 42 times')
    expect([text.selectionStart, text.selectionEnd]).toEqual([0, text.value.length])
    await step(() => button(t.leaks.window.byHand.back).click())
    expect(one('.finding__name').textContent).toBe('npm test')
    await press('.finding__copy')
    await press('.finding__copy')
    expect([closed.mock.calls.length, place, promptCopied.get()]).toEqual([1, projectPath('id-abc'), 0])
  })
})

describe('"Connected but barely used"', () => {
  const sent = vi.fn<LiveSource['command']>()

  async function openUnused(load?: LoadKind) {
    sent.mockResolvedValue(undefined as never)
    const row = findingRows(few, files).find((each) => each.id === 'unused')!
    const servers = { 'docs-search': { pkg: 'docs-search', tracker: false }, browser: { pkg: 'browser', tracker: true } }
    await mount(
      createElement(UnusedModal, {
        finding: row, leaks: few, inventory: { ...files, servers }, project: 'id-abc', label: 'Shop', period: 'November', trim: true, load, onNorm: norm, onClose: closed,
      }),
      { ...source, command: sent },
    )
  }
  const names = () => all('.finding__row').map((row) => row.querySelector('.finding__cut')!.textContent)
  const rowOf = (name: string) => step(() => all('.finding__row')[names().indexOf(name)]!.click())
  const { actions } = t.leaks.unused

  it('keeps each row’s choice while others are picked, tells the plan, and applies them all at once', async () => {
    await openUnused()
    const apply = one<HTMLButtonElement>('.finding__apply')
    expect(apply.disabled).toBe(true)
    expect(one('.finding__inside').textContent).toContain(t.leaks.unused.nothing)
    await rowOf('video-planner')
    await step(() => button(actions.hide).click())
    await rowOf('docs-search')
    await step(() => button(actions.postpone).click())
    expect(all('.finding__plan li')).toHaveLength(2)
    expect(all('.finding__chosen').map((each) => each.textContent)).toEqual([actions.hide, actions.postpone])
    await press('.finding__apply')
    expect(sent.mock.calls[0]!.slice(0, 2)).toEqual(['leaks/apply', { project: 'id-abc', items: [
      { kind: 'skill', name: 'video-planner', action: 'off' },
      { kind: 'mcp', name: 'docs-search', action: 'postpone' },
    ] }])
    expect(closed).toHaveBeenCalledOnce()
  })

  it('takes a choice back by the same press', async () => {
    await openUnused()
    await step(() => button(actions.keep).click())
    expect(one<HTMLButtonElement>('.finding__apply').disabled).toBe(false)
    await step(() => button(actions.keep).click())
    expect([one<HTMLButtonElement>('.finding__apply').disabled, all('.finding__chosen').length]).toEqual([true, 0])
  })

  it('does not turn off the tracker’s server and says why', async () => {
    await openUnused()
    await rowOf('browser')
    const off = button(actions.off)
    expect(off.disabled || off.getAttribute('aria-disabled') === 'true').toBe(true)
    await step(() => off.click())
    expect(one('.finding__chosen')).toBeNull()
    expect(document.body.innerHTML).toContain(t.leaks.unused.offTracker)
  })

  it.each<[LoadKind, string]>([['mcp', 'docs-search'], ['skill', 'video-planner']])('opened from the start’s %s part, stands on the first of them', async (load, name) => {
    await openUnused(load)
    expect(one('.finding__name').textContent).toBe(name)
  })

  it('has one primary button, "Apply": the prompt is there too, a secondary one', async () => {
    await openUnused()
    expect(all('.finding .button--primary').map((each) => each.textContent)).toEqual([t.leaks.unused.apply])
    await press('.finding__copy')
    expect(written.mock.calls[0]![0]).toContain('MCP docs-search: loaded in')
  })
})

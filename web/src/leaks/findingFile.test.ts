// @vitest-environment happy-dom
import { act, createElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { MemoryRouter } from 'react-router'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { LeakFile, LeakFileText, LeakGrowth } from '../../../src/leaks/file-model.js'
import { fail } from '../../../src/notice/notice.js'
import { DEFAULT_LEAK_NORMS, type LeakId, type LeaksQuery } from '../../../src/stats/leaks.js'
import { setLanguage, t } from '../i18n/index.js'
import type { LiveSource } from '../live/connection.js'
import { LiveProvider } from '../live/context.js'
import { createFakeSource } from '../live/fake.js'
import { fakeLeaksInventory } from '../live/fakeLeaks.js'
import { commandLine, grownText, headFenced, readValue } from './FileInside.js'
import { FindingModal } from './FindingModal.js'
import { findingRows } from './findings.js'
import type { ItemFile } from './items.js'
import type { FileReads } from './useLeakFile.js'

// BTN-2523: a file inside a row of a finding's window.

vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)

const source = createFakeSource('?delay=0')
const query: LeaksQuery = { scope: 'all', account: null, tz: 'UTC', from: '2026-11-01', to: '2026-11-30', project: 'id-abc' }
const told = fakeLeaksInventory(null, 'ABC', DEFAULT_LEAK_NORMS, [])
const inventory = told.state === 'ok' ? told.data : (undefined as never)

let root: Root

const step = async (run: () => void = () => {}) => {
  await act(async () => run())
  await act(async () => void (await new Promise((resolve) => setTimeout(resolve, 5))))
}

async function open(id: LeakId, live: Partial<LiveSource> = {}) {
  const row = findingRows(null, inventory).find((each) => each.id === id)!
  const modal = createElement(FindingModal, {
    row, query, leaks: null, inventory, project: 'Shop', projectId: 'id-abc', period: 'November', names: {}, onUnused: () => {}, onNorm: () => {}, onClose: () => {},
  })
  root = createRoot(document.body.appendChild(document.createElement('div')))
  await step(() => root.render(createElement(LiveProvider, { source: { ...source, ...live }, children: createElement(MemoryRouter, {}, modal) })))
}

/** What the row shows now: a level a file covers stays mounted and hidden. */
const level = () => document.querySelector<HTMLElement>('.finding__level:not([hidden])')!
const all = (selector: string) => [...level().querySelectorAll<HTMLElement>(selector)]
const one = (selector: string) => all(selector)[0]!
const press = (element: HTMLElement) => step(() => element.click())
const name = () => one('.finding__name').textContent
const picked = () => all('.finding__piece[aria-pressed="true"]').map((each) => each.querySelector('.finding__cut')!.textContent)
const spot = () => one('.file-view__lines .file-view__spot')

const file = (change: Partial<LeakFileText> = {}): LeakFileText => ({
  state: 'ok', look: 'code', name: 'a.ts', bytes: 60, lines: 900, measure: 'lines', from: 1, whole: true, text: 'one\ntwo\nthree\nfour',
  pieces: [{ name: 'big', line: 2, lines: 3, bytes: 14 }, { name: 'small', line: 1, lines: 1, bytes: 3 }], ...change,
})

beforeEach(() => {
  setLanguage('en')
  vi.stubGlobal('matchMedia', () => ({ matches: false, addEventListener() {}, removeEventListener() {} }))
})

afterEach(async () => {
  await act(async () => root?.unmount())
  document.body.innerHTML = ''
})

describe('a file inside a row', () => {
  it('reads the file of the open row alone, and lights the piece that is picked', async () => {
    const leakFile = vi.fn<LiveSource['leakFile']>(async () => file())
    await open('bigFiles', { leakFile })
    expect(leakFile).toHaveBeenCalledOnce()
    expect(picked()).toEqual(['bigline 2'])
    expect([spot().style.getPropertyValue('--at'), spot().style.getPropertyValue('--lines')]).toEqual(['1', '3'])
    await press(all('.finding__piece')[1]!)
    expect(picked()).toEqual(['smallline 1'])
    expect([spot().style.getPropertyValue('--at'), spot().style.getPropertyValue('--lines')]).toEqual(['0', '1'])
    expect(leakFile).toHaveBeenCalledOnce()
  })

  it('asks for the lines around a piece that did not come, and lights it when they do', async () => {
    const leakFile = vi.fn<LiveSource['leakFile']>(async (_query, line) => file({ whole: false, from: line === 1 ? 1 : 600, pieces: [{ name: 'near', line: 2, lines: 1, bytes: 9 }, { name: 'far', line: 602, lines: 1, bytes: 3 }] }))
    await open('bigFiles', { leakFile })
    await press(all('.finding__piece')[1]!)
    expect(leakFile.mock.calls.map(([, line]) => line)).toEqual([1, 602])
    expect(one('.file-view__numbers').textContent).toBe('600\n601\n602\n603')
    expect(spot().style.getPropertyValue('--at')).toBe('2')
    await press(all('.finding__turn-lines button').at(-1)!)
    expect(leakFile.mock.calls.at(-1)![1]).toBe(604)
    expect(picked()).toEqual([])
  })

  it('opens the file of a memory record in the row’s place, and goes back to the index as it was left', async () => {
    const leakFile = vi.fn<LiveSource['leakFile']>(source.leakFile)
    await open('instructions', { leakFile })
    await press([...document.querySelectorAll<HTMLElement>('.finding__row')].find((row) => row.textContent!.includes('MEMORY.md'))!)
    await press(all('.finding__piece')[1]!)
    const chosen = picked()
    await press(one('.finding__leads button'))
    expect(name()).toBe('release-checklist.md')
    expect(leakFile.mock.calls.at(-1)![0]).toMatchObject({ project: 'id-abc', ask: { kind: 'memory', name: 'release-checklist.md' } })
    const reads = leakFile.mock.calls.length
    await press(one('.finding__up'))
    expect([name(), picked(), leakFile.mock.calls.length]).toEqual(['MEMORY.md', chosen, reads])
  })

  it('opens the settings of a hook at its command', async () => {
    await open('hooks')
    await press(all('.finding__go').at(-1)!)
    expect(name()).toBe('.claude/settings.json')
    const line = Number(spot().style.getPropertyValue('--at'))
    expect(one('.file-view__lines').textContent!.split('\n')[line]).toContain('node scripts/lint-changed.mjs')
  })

  it('says what failed and reads it again, the growth apart from the file', async () => {
    const silent = fail('leaks.fileSilent', { machine: 'Workstation' })
    const leakFile = vi.fn<LiveSource['leakFile']>(source.leakFile).mockRejectedValueOnce(silent)
    const leakGrowth = vi.fn<LiveSource['leakGrowth']>(source.leakGrowth)
    await open('bigFiles', { leakFile, leakGrowth })
    expect(level().textContent).toContain('Workstation')
    await press(all('button').find((each) => each.textContent === t.common.retry)!)
    expect(all('.finding__piece').length).toBeGreaterThan(0)
    expect([leakFile.mock.calls.length, leakGrowth.mock.calls.length]).toEqual([2, 1])
  })

  it.each<[string, LeakFile]>([
    [t.leaks.window.file.fine, { state: 'gone' }],
    [t.leaks.window.file.outside, { state: 'outside' }],
    [t.leaks.window.file.binary('48.2 KB'), { state: 'binary', bytes: 48_200 }],
    [t.leaks.window.file.large('9000 KB'), { state: 'large', bytes: 9_000_000 }],
  ])('says "%s" in the text’s place', async (said, answer) => {
    await open('bigFiles', { leakFile: async () => answer })
    expect(one('.finding__say').textContent).toBe(said)
    expect(all('.finding__file')).toEqual([])
  })

  it('shows the whole file of a language it cannot split, with no piece lit', async () => {
    await open('bigFiles', { leakFile: async () => file({ pieces: null }) })
    expect(one('.finding__say').textContent).toBe(t.leaks.window.notes.notSplit)
    expect([one('.file-view__lines').textContent, spot()]).toEqual(['one\ntwo\nthree\nfour', undefined])
  })
})

describe('why a file grew', () => {
  const grown = (answer: LeakGrowth) => open('bigFiles', { leakGrowth: async () => answer })
  const cell = () => all('.finding__fact').find((each) => each.textContent!.startsWith('In 30 days'))!.querySelector('dd')!.textContent
  const text = () => one('.finding__grew').textContent

  it('opens the card of a task and only names a commit without one', async () => {
    const by = (task: string | null, title: string, lines: number) => ({ task, title, commit: '9f8e7d6', lines, bytes: lines * 30 })
    await grown({ state: 'ok', net: { lines: 96, bytes: 2_900 }, by: [by('ABC-4', 'Discount codes', 71), by(null, 'Retries', 25)] })
    expect(cell()).toBe('+96')
    expect(all('.finding__grown').map((each) => [each.tagName, each.textContent])).toEqual([['A', '+71ABC-4Discount codes'], ['DIV', '+259f8e7d6Retries']])
  })

  it('does not call a file outside git one that did not grow', async () => {
    await grown({ state: 'untracked' })
    expect([cell(), text()]).toEqual([t.leaks.window.unknown, expect.stringContaining(t.leaks.window.file.untracked)])
  })

  it('says so when no task added to it', async () => {
    await grown({ state: 'ok', net: { lines: -40, bytes: -1_300 }, by: [] })
    expect([cell(), text()]).toEqual(['−40', expect.stringContaining(t.leaks.window.file.none)])
  })
})

describe('the words of a file', () => {
  it('writes growth with its sign, small sizes in bytes', () => {
    expect([grownText({ lines: 12, bytes: 3_100 }, 'lines'), grownText({ lines: 12, bytes: 3_100 }, 'bytes'), grownText({ lines: -1, bytes: -40 }, 'bytes'), grownText({ lines: 0, bytes: 0 }, 'lines')])
      .toEqual(['+12', '+3.1 KB', '−40 B', '0'])
  })

  it('finds a hook’s command written with escapes, and its arguments apart', () => {
    const settings = '{\n  "hooks": [\n    { "matcher": "Edit" },\n      "command": "node \\"C:\\\\hooks\\\\guard.mjs\\"",\n  ]\n}'
    expect(commandLine(settings, 'node "C:\\hooks\\guard.mjs" --strict')).toBe(4)
    expect(commandLine(settings, 'node other.mjs')).toBeNull()
  })

  it('fences the fields a memory file begins with, its lines where they were, and no rule further down', () => {
    expect(headFenced('---\nname: a\ntype: b\n---\n\nText')).toBe('```yaml\nname: a\ntype: b\n```\n\nText')
    expect(headFenced('Text\n---\nmore\n---')).toBe('Text\n---\nmore\n---')
  })

  it('leaves a cell open while the file is read, and dashes what it cannot tell', () => {
    const item: ItemFile = { machine: null, ask: { kind: 'code', path: 'a.ts' } }
    const reads = (change: Partial<FileReads>): FileReads => ({ file: { is: 'reading' }, growth: { is: 'reading' }, goTo: () => {}, again: () => {}, ...change })
    expect([readValue('size', item, reads({})), readValue('grown', item, reads({}))]).toEqual(['…', '…'])
    const error = { is: 'error' as const, error: { code: 'leaks.badFile' as const, params: {} } }
    expect([readValue('size', item, reads({ file: error })), readValue('grown', item, reads({ growth: error }))]).toEqual(['—', '—'])
    const read = reads({ file: { is: 'read', data: file({ bytes: 18_900 }) } })
    expect([readValue('size', item, read), readValue('sections', item, read)]).toEqual(['18.9 KB', '2'])
    expect(readValue('sections', item, reads({ file: { is: 'read', data: file({ pieces: null }) } }))).toBe('—')
  })
})

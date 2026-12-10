// @vitest-environment happy-dom
import { act, createElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { FeedLine } from '../../../src/sessions/transcript.js'
import { CallSources } from './CallBody.js'
import { ToolGroup } from './ToolCalls.js'
import { ChecksContext, type FeedChecks } from './checkRuns.js'
import type { Call } from './toolGroups.js'
import type { TranscriptMedia } from './transcriptMedia.js'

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

const media: TranscriptMedia = { items: [], keys: [], byTool: new Map(), byFile: new Map(), byShare: new Map() }
const call = (line: FeedLine): Call => ({ line, failure: null })
const commit = call({ at: '2026-11-29T18:47:00Z', kind: 'tool', tool: 't1', name: 'Bash', subject: 'Commit the task’s work', text: 'Bash Commit', detail: 'git commit -q' })
const comment = call({ at: '2026-11-29T18:47:05Z', kind: 'tool', tool: 't2', name: 'mcp__plugin_tasks_tasks__task_comment', text: 'plugin_tasks_tasks task_comment ABC-5' })

const render = (calls: Call[], checks: FeedChecks = {}) =>
  act(async () => root.render(createElement(ChecksContext.Provider, { value: checks }, createElement(ToolGroup, { calls, media, onOpen: () => {} }))))
const toggles = () => [...host.querySelectorAll<HTMLButtonElement>('button[aria-expanded]')]
const click = (button: HTMLButtonElement) => act(async () => button.click())

describe('ToolGroup', () => {
  it('stays open with the call opened while the group was one call when a second call joins it', async () => {
    await render([commit])
    await click(toggles()[0]!)
    expect(toggles()[0]!.getAttribute('aria-expanded')).toBe('true')
    await render([commit, comment])
    const [group, first] = toggles()
    expect(group!.getAttribute('aria-expanded')).toBe('true')
    expect(first!.getAttribute('aria-expanded')).toBe('true')
    expect(host.querySelector('.call-io pre')?.textContent).toBe('git commit -q')
  })

  it("reads an opened call's input and output once, and shows a read's lines with their numbers", async () => {
    const read = call({ at: '2026-11-29T18:47:00Z', kind: 'tool', tool: 't3', name: 'Read', subject: 'C:\\repo\\web\\a.css', text: 'Read a.css', range: { from: 7, to: 8 } })
    const load = vi.fn(async () => ({ input: { file_path: 'C:\\repo\\web\\a.css' }, output: '     7→.a {\n     8→}' }))
    await act(async () => root.render(createElement(CallSources.Provider, { value: { load, workdir: 'C:/repo' } }, createElement(ToolGroup, { calls: [read], media, onOpen: () => {} }))))
    expect(host.querySelector('.call-path__folder')?.textContent).toBe('web/')
    expect(host.querySelector('.tools__range')?.textContent).toBe('lines 7–8')
    expect(load).not.toHaveBeenCalled()
    await click(toggles()[0]!)
    expect(load).toHaveBeenCalledWith('t3', { subject: 'C:\\repo\\web\\a.css' })
    expect([...host.querySelectorAll('.call-io__num')].map((each) => each.textContent)).toEqual(['7', '8'])
    expect([...host.querySelectorAll('.call-io__code')].map((each) => each.textContent)).toEqual(['.a {', '}'])
  })

  it('folds into its line when the lone call was left closed', async () => {
    await render([commit])
    await render([commit, comment])
    expect(toggles()[0]!.getAttribute('aria-expanded')).toBe('false')
  })

  it('folds again when the lone call was opened and closed before the second call', async () => {
    await render([commit])
    await click(toggles()[0]!)
    await click(toggles()[0]!)
    await render([commit, comment])
    expect(toggles()[0]!.getAttribute('aria-expanded')).toBe('false')
  })
})

describe('call time (BTN-2080)', () => {
  const test = call({ at: '2026-11-29T18:47:00Z', kind: 'tool', tool: 't3', name: 'Bash', subject: 'Run the tests', text: 'Bash Run', detail: 'npm test', took: 95_000 })
  const read = call({ at: '2026-11-29T18:48:00Z', kind: 'tool', tool: 't4', name: 'Read', subject: 'C:/w/a.ts', text: 'Read a.ts', took: 4_000 })
  const build: Call = { ...commit, line: { ...commit.line, took: 12_000 } }
  const checks: FeedChecks = { 'npm test': { kinds: ['test'], runners: ['npm'] } }
  const times = () => [...host.querySelectorAll('.tools__took')].map((node) => node.textContent)

  it('shows the time of a check call only', async () => {
    await render([test], checks)
    expect(times()).toEqual(['1:35'])
    await render([read], checks)
    expect(times()).toEqual([])
    await render([build], checks)
    expect(times()).toEqual([])
  })

  it('shows no time on a check call before the checks came', async () => {
    await render([test])
    expect(times()).toEqual([])
  })

  it('shows no summed time on a group', async () => {
    await render([test, read], checks)
    expect(times()).toEqual([])
    await click(toggles()[0]!)
    expect(times()).toEqual(['1:35'])
  })
})

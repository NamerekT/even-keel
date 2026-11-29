// @vitest-environment happy-dom
import { act, createElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { FeedLine } from '../../../src/sessions/transcript.js'
import { ToolGroup } from './ToolCalls.js'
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

const render = (calls: Call[]) => act(async () => root.render(createElement(ToolGroup, { calls, media, onOpen: () => {} })))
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
    expect(host.querySelector('.tools__detail')?.textContent).toBe('git commit -q')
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

// @vitest-environment happy-dom
import { act, createElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { FeedLine } from '../../../src/sessions/transcript.js'
import { TurnDrawing } from './TurnDrawing.js'
import { turnDrawing, type Drawing } from './turnDrawings.js'

vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)

const since = null
const running = (tool: string) => ({ kind: 'running', tool, since }) as const
const shell = (text: string, detail: string): FeedLine => ({ at: '2026-12-24T10:00:00Z', kind: 'tool', text, detail, name: 'Bash', tool: 'toolu_1' })

describe('turnDrawing', () => {
  it.each<[Parameters<typeof turnDrawing>[0], Drawing]>([
    [{ kind: 'thinking', since }, 'rings'],
    [{ kind: 'starting', since: '2026-12-24T10:00:00Z' }, 'wave'],
    [{ kind: 'background', command: 'npm run build', since }, 'wave'],
    [running('Read src/order.ts'), 'lines'],
    [running('Edit src/order.ts'), 'lines'],
    [running('Write src/order.ts'), 'lines'],
    [running('Grep chainOrder'), 'scan'],
    [running('Glob'), 'scan'],
    [running('Bash git status'), 'tiles'],
    [running('Shell git status'), 'tiles'],
    [running('playwright browser_click'), 'tiles'],
  ])('%o is drawn as %s', (phase, drawing) => {
    expect(turnDrawing(phase, [], {})).toBe(drawing)
  })

  it.each([
    ['test', 'grid'],
    ['e2e', 'grid'],
    ['types', 'tiles'],
    ['build', 'tiles'],
  ] as const)('a command the service knows as a check of kind %s is drawn as %s', (kind, drawing) => {
    const lines = [shell('Bash npm run it', 'npm run it\necho done')]
    expect(turnDrawing(running('Bash npm run it'), lines, { 'npm run it\necho done': { kinds: [kind], runners: [] } })).toBe(drawing)
  })

  it('takes the running call, not an earlier test run', () => {
    const lines = [shell('Bash npm test', 'npm test'), shell('Bash git status', 'git status')]
    expect(turnDrawing(running('Bash git status'), lines, { 'npm test': { kinds: ['test'], runners: [] } })).toBe('tiles')
  })
})

describe('TurnDrawing', () => {
  let host: HTMLElement
  let root: Root

  beforeEach(() => {
    vi.useFakeTimers()
    host = document.createElement('div')
    root = createRoot(host)
  })

  afterEach(async () => {
    await act(async () => root.unmount())
    vi.useRealTimers()
  })

  const draw = (drawing: Drawing) => act(async () => root.render(createElement(TurnDrawing, { drawing })))
  const wait = (ms: number) => act(async () => vi.advanceTimersByTime(ms))
  const shown = () => [...host.querySelectorAll('svg')].map((each) => `${each.dataset.drawing}${each.classList.contains('turn-drawing--leaving') ? ' leaving' : ''}`)

  it('changes at once when the last one has stood for a second, and the last one fades out under it', async () => {
    await draw('rings')
    await wait(1000)
    await draw('scan')
    await wait(0)
    expect(shown()).toEqual(['rings leaving', 'scan'])
    await wait(300)
    expect(shown()).toEqual(['scan'])
  })

  it('holds a drawing for a second, then goes to the action of that moment, past the ones between', async () => {
    await draw('rings')
    await wait(2000)
    await draw('scan')
    await wait(300)
    await draw('lines')
    await wait(300)
    await draw('rings')
    await wait(300)
    expect(shown()).toEqual(['scan'])
    await wait(100)
    expect(shown()).toEqual(['scan leaving', 'rings'])
  })

  it('stays the same element when the next action has the same drawing', async () => {
    await draw('lines')
    const before = host.querySelector('svg')
    await wait(2000)
    await draw('lines')
    await wait(2000)
    expect(host.querySelector('svg')).toBe(before)
    expect(shown()).toEqual(['lines'])
  })

  it('stays when an action between was over before the change', async () => {
    await draw('rings')
    await wait(200)
    await draw('scan')
    await wait(200)
    await draw('rings')
    await wait(2000)
    expect(shown()).toEqual(['rings'])
  })
})

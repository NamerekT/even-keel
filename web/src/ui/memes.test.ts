import { describe, expect, it } from 'vitest'
import type { TaskSession } from '../../../src/chain/launches.js'
import type { ChainBlock } from '../state.js'
import {
  actEnd,
  CHAT_SELECT,
  chatAt,
  chatTime,
  drawMeme,
  emptyCard,
  type Harbor,
  harborMemes,
  limitsFixReset,
  limitsFixStarts,
  limitsGone,
  longestRun,
  momentsOf,
  pickMeme,
  playMotion,
  type Scene,
  selectionAt,
} from './memes.js'

const block = (id: string, extra: Partial<ChainBlock> = {}): ChainBlock =>
  ({ id, open: true, locked: false, question: false, skipped: false, sessions: [], ...extra }) as ChainBlock
const runs = (...how: string[]) => how.map((each) => ({ how: each })) as TaskSession[]
const scene = (extra: Partial<Scene> = {}): Scene => ({
  loaded: true,
  blocks: [block('ABC-1')],
  backlog: 2,
  status: { kind: 'idle' },
  unattended: false,
  monthCost: null,
  ...extra,
})

describe('momentsOf', () => {
  it('sees dead calm when the project has nothing open, the backlog included', () => {
    expect(momentsOf(scene({ blocks: [block('ABC-1', { open: false })], backlog: 0 }))).toEqual(['calm'])
  })

  it('finds an empty backlog suspicious only while the chain still has work', () => {
    expect(momentsOf(scene({ backlog: 0 }))).toContain('backlogEmpty')
    expect(momentsOf(scene({ backlog: 0, blocks: [] }))).not.toContain('backlogEmpty')
  })

  it('says nothing about the project before its chain is read', () => {
    expect(momentsOf(scene({ loaded: false, blocks: [], backlog: 0 }))).toEqual([])
  })

  it('offers a session slot while the chain stands with work to do', () => {
    expect(momentsOf(scene())).toContain('stopped')
    expect(momentsOf(scene({ status: { kind: 'running', limitUntil: null } }))).not.toContain('stopped')
  })

  it('tells the autopilot from the night shift and from the limit wait', () => {
    const running = { kind: 'running', limitUntil: null } as const
    expect(momentsOf(scene({ status: running }))).toContain('autopilot')
    expect(momentsOf(scene({ status: running, unattended: true }))).toEqual(['overnight'])
    expect(momentsOf(scene({ status: { kind: 'running', limitUntil: '2026-10-10T12:00:00Z' } }))).toEqual(['limit'])
  })

  it('counts reruns and checkpoints on open tasks only', () => {
    expect(momentsOf(scene({ blocks: [block('ABC-1', { sessions: runs('launch', 'relay', 'launch') })] }))).toContain('rerun')
    expect(momentsOf(scene({ blocks: [block('ABC-1', { sessions: runs('launch', 'checkpoint') })] }))).toContain('checkpoint')
    expect(momentsOf(scene({ blocks: [block('ABC-1', { open: false, sessions: runs('launch', 'checkpoint', 'launch') })] }))).not.toContain('rerun')
  })

  it('sees a choice while a live session of an open task waits in AskUserQuestion', () => {
    const asking = (extra: Partial<ChainBlock>) => scene({ blocks: [block('ABC-1', { session: { asking: true } as ChainBlock['session'], ...extra })] })
    expect(momentsOf(asking({}))).toContain('choice')
    expect(momentsOf(asking({ open: false }))).not.toContain('choice')
    expect(momentsOf(scene({ blocks: [block('ABC-1', { session: { asking: false } as ChainBlock['session'] })] }))).not.toContain('choice')
    expect(momentsOf(scene())).not.toContain('choice')
  })

  it('notices a month over a thousand dollars', () => {
    expect(momentsOf(scene({ monthCost: 1000 }))).toContain('spend')
    expect(momentsOf(scene({ monthCost: 999.99 }))).not.toContain('spend')
  })
})

describe('longestRun', () => {
  it('takes the open task with the most sessions', () => {
    expect(longestRun([block('ABC-1', { sessions: runs('launch', 'launch') }), block('ABC-2', { sessions: runs('launch', 'launch', 'launch', 'launch') })])).toBe(4)
  })
})

describe('pickMeme', () => {
  it('takes a moment on the lowest quarter of the draw', () => {
    const draws = [0.2, 0.7]
    expect(pickMeme(['calm', 'spend'], 5, () => draws.shift()!)).toEqual({ moment: 'spend' })
  })

  it('takes a general line, the drive, a play from its first act or a chat above that quarter, and always without moments', () => {
    const draws = [0.3, 0.36]
    expect(pickMeme(['calm'], 5, () => draws.shift()!)).toEqual({ drive: true })
    expect(pickMeme([], 5, () => 0.45)).toEqual({ play: 'picture', act: 0 })
    expect(pickMeme([], 5, () => 0.5)).toEqual({ play: 'spoons', act: 0 })
    expect(pickMeme([], 5, () => 0.55)).toEqual({ play: 'slip', act: 0 })
    expect(pickMeme([], 5, () => 0.65)).toEqual({ play: 'reset', act: 0 })
    expect(pickMeme([], 5, () => 0.7)).toEqual({ chat: 'keepGoing' })
    expect(pickMeme([], 5, () => 0.75)).toEqual({ chat: 'areYouSure' })
    expect(pickMeme([], 5, () => 0.8)).toEqual({ chat: 'justAsking' })
    expect(pickMeme([], 5, () => 0.9)).toEqual({ chat: 'fixTest' })
    expect(pickMeme([], 5, () => 0.99)).toEqual({ chat: 'recommended' })
    expect(pickMeme([], 5, () => 0)).toEqual({ line: 0 })
  })

  it('never draws the previous line again', () => {
    expect(pickMeme([], 5, () => 0, { line: 0 })).toEqual({ line: 1 })
    expect(pickMeme([], 5, () => 0.35, { drive: true })).toEqual({ line: 4 })
    expect(pickMeme([], 5, () => 0.4, { drive: true })).toEqual({ play: 'picture', act: 0 })
    expect(pickMeme([], 5, () => 0.4, { play: 'picture', act: 3 })).toEqual({ drive: true })
    expect(pickMeme([], 5, () => 0.45, { play: 'picture', act: 3 })).toEqual({ play: 'spoons', act: 0 })
    expect(pickMeme([], 5, () => 0.55, { play: 'spoons', act: 3 })).toEqual({ play: 'slip', act: 0 })
    expect(pickMeme([], 5, () => 0.7, { play: 'reset', act: 3 })).toEqual({ chat: 'keepGoing' })
    expect(pickMeme([], 5, () => 0.75, { chat: 'keepGoing' })).toEqual({ chat: 'areYouSure' })
    expect(pickMeme([], 5, () => 0.9, { chat: 'justAsking' })).toEqual({ chat: 'fixTest' })
    expect(pickMeme([], 5, () => 0.99, { chat: 'recommended' })).toEqual({ chat: 'fixTest' })
    expect(pickMeme([], 1, () => 0.05, { line: 0 })).toEqual({ drive: true })
  })

  it('leaves the previous moment out of the moments', () => {
    const draws = [0.2, 0]
    expect(pickMeme(['calm', 'spend'], 5, () => draws.shift()!, { moment: 'calm' })).toEqual({ moment: 'spend' })
    expect(pickMeme(['calm'], 5, () => 0, { moment: 'calm' })).toEqual({ line: 0 })
  })

  it('draws the limits chat, with its reset, only when it is given one', () => {
    expect(pickMeme([], 5, () => 0.999)).toEqual({ chat: 'recommended' })
    expect(pickMeme([], 5, () => 0.999, undefined, { limitsReset: null })).toEqual({ chat: 'recommended' })
    expect(pickMeme([], 5, () => 0.999, undefined, { limitsReset: '2pm' })).toEqual({ chat: 'limits', reset: '2pm' })
    expect(pickMeme([], 5, () => 0.9, undefined, { limitsReset: '2pm' })).toEqual({ chat: 'recommended' })
  })

  it('never draws the limits chat twice in a row, and forgets it once the chat is not offered', () => {
    expect(pickMeme([], 5, () => 0.999, { chat: 'limits', reset: '2pm' }, { limitsReset: '2pm' })).toEqual({ chat: 'recommended' })
    expect(pickMeme([], 5, () => 0.999, { chat: 'limits', reset: '2pm' })).toEqual({ chat: 'recommended' })
    expect(pickMeme([], 5, () => 0, { chat: 'limits', reset: '2pm' })).toEqual({ line: 0 })
  })
})

describe('the set both places draw from', () => {
  const harbor = [{ kind: 'self' }, { kind: 'questions', count: 3 }] as const

  it('has the lines about the projects among the general ones, never twice in a row', () => {
    expect(pickMeme([], 5, () => 0.999, undefined, { harbor })).toEqual({ harbor: { kind: 'questions', count: 3 } })
    expect(pickMeme([], 5, () => 0.999, { harbor: { kind: 'questions', count: 4 } }, { harbor })).toEqual({ harbor: { kind: 'self' } })
  })

  it('names the project a moment is true for', () => {
    const projects = [
      { label: 'ABC', moments: ['calm' as const], runs: 0 },
      { label: 'XYZ', moments: ['rerun' as const], runs: 4 },
    ]
    const draws = [0, 0.9, 0]
    expect(drawMeme({ projects, harbor: [] }, 5, () => draws.shift()!)).toEqual({ moment: 'rerun', runs: 4, of: 'XYZ' })
  })

  it('takes a kind of moment once however many projects it is true for, then one of them', () => {
    const projects = ['A', 'B', 'C'].map((label) => ({ label, moments: label === 'C' ? ['calm' as const, 'spend' as const] : ['calm' as const], runs: 0 }))
    const kinds = [0, 0.5, 0]
    expect(drawMeme({ projects, harbor: [] }, 5, () => kinds.shift()!)).toEqual({ moment: 'spend', runs: 0, of: 'C' })
    const which = [0, 0, 0.5]
    expect(drawMeme({ projects, harbor: [] }, 5, () => which.shift()!)).toEqual({ moment: 'calm', runs: 0, of: 'B' })
  })

  it('names no project on that project\'s own page', () => {
    const draws = [0, 0, 0]
    expect(drawMeme({ projects: [{ label: null, moments: ['calm'], runs: 0 }], harbor: [] }, 5, () => draws.shift()!)).toEqual({ moment: 'calm', runs: 0 })
  })
})

describe('limitsFixReset', () => {
  const now = new Date(2026, 10, 23, 12, 0)
  const window = (usedPercentage: number, resetsAt = new Date(2026, 10, 23, 14, 0)) => ({ usedPercentage, resetsAt: resetsAt.toISOString() })

  it('offers the chat from 90% of the five-hour window, with the reset as the CLI says it', () => {
    expect(limitsFixReset({ window: window(89.9), outdated: false }, now)).toBeNull()
    expect(limitsFixReset({ window: window(90), outdated: false }, now)).toBe('2pm')
    expect(limitsFixReset({ window: window(100, new Date(2026, 10, 23, 9, 30)), outdated: false }, new Date(2026, 10, 23, 8, 0))).toBe('9:30am')
  })

  it('keeps the chat away without a window, with outdated limits or a reset already past', () => {
    expect(limitsFixReset(null, now)).toBeNull()
    expect(limitsFixReset({ window: window(100), outdated: true }, now)).toBeNull()
    expect(limitsFixReset({ window: window(100, new Date(2026, 10, 23, 11, 0)), outdated: false }, now)).toBeNull()
  })
})

describe('the limits chat', () => {
  const pace = { charMs: 10, pauseMs: 100 }
  const chat = [{ agent: 'Fix.' }, { agent: 'Update' }, { agent: 'Great!' }, { human: 'where' }, { agent: 'Hit' }]
  // 'Fix.' typed by 40, 'Update' from 140 to 200, 'Great!' from 2200, 'where' at 10200, 'Hit' from 12200 to 12230.
  const starts = limitsFixStarts(chat, pace)

  it('starts the third line two seconds after the second is typed, asks at eight and answers at ten', () => {
    expect(starts).toEqual([0, 140, 2200, 10_200, 12_200])
    expect(chatTime(chat, pace, starts)).toBe(12_230)
    expect(chatAt(chat, 2199, pace, null, starts).said).toEqual([4, 6, -1, -1, -1])
    expect(chatAt(chat, 2200, pace, null, starts).said).toEqual([4, 6, 0, -1, -1])
    expect(chatAt(chat, 10_199, pace, null, starts).said).toEqual([4, 6, 6, -1, -1])
    expect(chatAt(chat, 10_200, pace, null, starts).said).toEqual([4, 6, 6, 5, -1])
    expect(chatAt(chat, 12_210, pace, null, starts).said).toEqual([4, 6, 6, 5, 1])
  })

  it('takes the limits away as the third line starts and gives them back ten seconds later', () => {
    expect(limitsGone(starts, 2199)).toBe(false)
    expect(limitsGone(starts, 2200)).toBe(true)
    expect(limitsGone(starts, 12_199)).toBe(true)
    expect(limitsGone(starts, 12_200)).toBe(false)
    expect(limitsGone(starts, Infinity)).toBe(false)
  })
})

describe('playMotion', () => {
  const pace = { charMs: 10, pauseMs: 100 }
  const parts = ['Full picture.', ' Full.', ' Picture.']
  // Typed by: 'Full picture.' at 130, ' Full.' starts at 230 and ends at 290, ' Picture.' starts at 390 and ends at 480.

  it('stops the sea when the second part of the picture starts and the cloud once the line is typed', () => {
    expect(playMotion('picture', 0, 4, 229, parts, pace)).toEqual({ sea: 1, cloud: 1 })
    expect(playMotion('picture', 0, 4, 230, parts, pace)).toEqual({ sea: 0, cloud: 1 })
    expect(playMotion('picture', 0, 4, 479, parts, pace)).toEqual({ sea: 0, cloud: 1 })
    expect(playMotion('picture', 0, 4, 480, parts, pace)).toEqual({ sea: 0, cloud: 0 })
  })

  it("keeps everything still in the picture's middle acts and runs it backwards in the last", () => {
    expect(playMotion('picture', 1, 4, 0, parts, pace)).toEqual({ sea: 0, cloud: 0 })
    expect(playMotion('picture', 2, 4, 5000, parts, pace)).toEqual({ sea: 0, cloud: 0 })
    expect(playMotion('picture', 3, 4, 0, parts, pace)).toEqual({ sea: -1, cloud: -1 })
  })

  it('leaves the voyage alone in the other plays', () => {
    for (const act of [0, 3]) expect(playMotion('spoons', act, 4, 300, parts, pace)).toEqual({ sea: 1, cloud: 1 })
  })
})

describe('chatAt', () => {
  const pace = { charMs: 10, pauseMs: 100 }
  const chat = [{ human: 'go' }, { human: 'go' }, { agent: 'Done.' }, { agent: 'Yes' }]
  // Said by: both 'go' at 0 and 100, 'Done.' typed from 200 to 250, 'Yes' from 350 to 380.

  it('takes 100 ms between lines and types only the agent', () => {
    expect(chatTime(chat, pace)).toBe(380)
  })

  it('shows the human lines whole at once and types the agent lines, keeping the earlier ones', () => {
    const said = (elapsed: number) => chatAt(chat, elapsed, pace, null).said
    expect(said(0)).toEqual([2, -1, -1, -1])
    expect(said(99)).toEqual([2, -1, -1, -1])
    expect(said(100)).toEqual([2, 2, -1, -1])
    expect(said(200)).toEqual([2, 2, 0, -1])
    expect(said(230)).toEqual([2, 2, 3, -1])
    expect(said(349)).toEqual([2, 2, 5, -1])
    expect(said(350)).toEqual([2, 2, 5, 0])
    expect(said(Infinity)).toEqual([2, 2, 5, 3])
    expect(chatAt(chat, Infinity, pace, null).selected).toBe(0)
  })

  it('selects the lines from the bottom one by one, then deletes them all at once', () => {
    const { lineMs, holdMs } = CHAT_SELECT
    const all = 500 + 3 * lineMs
    expect(chatAt(chat, 499, pace, 500)).toEqual({ said: [2, 2, 5, 3], selected: 0 })
    expect(chatAt(chat, 500, pace, 500)).toEqual({ said: [2, 2, 5, 3], selected: 1 })
    expect(chatAt(chat, 500 + lineMs, pace, 500).selected).toBe(2)
    expect(chatAt(chat, all - 1, pace, 500).selected).toBe(3)
    expect(chatAt(chat, all + holdMs - 1, pace, 500)).toEqual({ said: [2, 2, 5, 3], selected: 4 })
    expect(chatAt(chat, all + holdMs, pace, 500)).toEqual({ said: [-1, -1, -1, -1], selected: 0 })
  })
})

describe('selectionAt', () => {
  const { lineMs, holdMs } = CHAT_SELECT

  it('selects nothing before the erase or without one', () => {
    expect(selectionAt(3, Infinity, null)).toBe(0)
    expect(selectionAt(3, 499, 500)).toBe(0)
  })

  it('selects a line per step from the bottom, holds them all, then deletes the pile at once', () => {
    expect(selectionAt(3, 500, 500)).toBe(1)
    expect(selectionAt(3, 500 + lineMs, 500)).toBe(2)
    expect(selectionAt(3, 500 + 2 * lineMs + holdMs - 1, 500)).toBe(3)
    expect(selectionAt(3, 500 + 2 * lineMs + holdMs, 500)).toBeNull()
  })

  it('selects a single line at once', () => {
    expect(selectionAt(1, 500, 500)).toBe(1)
    expect(selectionAt(1, 500 + holdMs, 500)).toBeNull()
  })
})

describe('actEnd', () => {
  const pace = { charMs: 10, pauseMs: 100 }
  const parts = ['ab', 'cde']

  it('hands an act over to the next one a chat pause after it is typed', () => {
    expect(actEnd(parts, pace, { last: false, holdMs: 7000 })).toBe(150 + 100)
  })

  it('holds the last act for the whole hold before the pile is erased', () => {
    expect(actEnd(parts, pace, { last: true, holdMs: 7000 })).toBe(150 + 7000)
  })
})

describe('emptyCard', () => {
  it('keeps the plain line while open tasks are only held back', () => {
    expect(emptyCard({ done: 3, total: 5, backlog: 2 })).toBe('held')
  })

  it('points at the backlog when the chain is through and the backlog is not', () => {
    expect(emptyCard({ done: 5, total: 5, backlog: 2 })).toBe('shelved')
    expect(emptyCard({ done: 0, total: 0, backlog: 1 })).toBe('shelved')
  })

  it('tells a project with no tasks at all from one with everything done', () => {
    expect(emptyCard({ done: 0, total: 0, backlog: 0 })).toBe('ghost')
    expect(emptyCard({ done: 19, total: 19, backlog: 0 })).toBe('finished')
  })
})

describe('harborMemes', () => {
  const day = (date: string, counts: Record<string, number>) => ({ day: date, counts })
  const harbor = (extra: Partial<Harbor> = {}): Harbor => ({ projects: ['ABC', 'XYZ'], labels: {}, launches: [], questions: 0, fiveHour: null, ...extra })

  it('always has the line about itself', () => {
    expect(harborMemes(harbor())).toEqual([{ kind: 'self' }])
  })

  it('names the busiest day once it reaches fifty launches', () => {
    const launches = [day('2026-10-07', { ABC: 20, XYZ: 10 }), day('2026-10-08', { ABC: 40, XYZ: 12 })]
    expect(harborMemes(harbor({ launches }))).toContainEqual({ kind: 'peak', day: '2026-10-08', count: 52 })
    expect(harborMemes(harbor({ launches: [day('2026-10-08', { ABC: 49 })] })).map((meme) => meme.kind)).not.toContain('peak')
  })

  it('finds a favourite holding three quarters of at least fifty launches, among several projects', () => {
    const launches = [day('2026-10-08', { ABC: 45, XYZ: 15 })]
    expect(harborMemes(harbor({ launches }))).toContainEqual({ kind: 'favorite', project: 'ABC', label: 'ABC', count: 45, total: 60 })
    expect(harborMemes(harbor({ launches: [day('2026-10-08', { ABC: 44, XYZ: 16 })] })).map((meme) => meme.kind)).not.toContain('favorite')
    expect(harborMemes(harbor({ projects: ['ABC'], launches: [day('2026-10-08', { ABC: 60 })] })).map((meme) => meme.kind)).not.toContain('favorite')
  })

  it('names the favourite by its label, not its id (BTN-1463)', () => {
    const id = '7082528b-67e6-4c08-9480-ae1884e2c268'
    const other = '1f0c2d3e-4b5a-6978-8a9b-0c1d2e3f4a5b'
    const launches = [day('2026-10-08', { [id]: 45, [other]: 15 })]
    const memes = harborMemes(harbor({ projects: [id, other], labels: { [id]: 'ABC Demo', [other]: 'XYZ' }, launches }))
    expect(memes).toContainEqual({ kind: 'favorite', project: id, label: 'ABC Demo', count: 45, total: 60 })
  })

  it('counts waiting questions from three and the five-hour limit from half', () => {
    expect(harborMemes(harbor({ questions: 3, fiveHour: 50 }))).toEqual([{ kind: 'self' }, { kind: 'questions', count: 3 }, { kind: 'limit', percent: 50 }])
    expect(harborMemes(harbor({ questions: 2, fiveHour: 49.9 }))).toEqual([{ kind: 'self' }])
  })
})

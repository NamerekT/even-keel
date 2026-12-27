import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { DEFAULT_LEAK_NORMS, type LeakId, type LeaksInventory, type OverEstimateRow, type StatsLeaks } from '../../../src/stats/leaks.js'
import { setLanguage, t } from '../i18n/index.js'
import { itemsOf, totalOf, type Block, type Item } from './items.js'
import { promptOf } from './prompt.js'

const over: OverEstimateRow = { task: 'ABC-4', title: 'Cart totals', estimateMin: 20, workMin: 74, waitMin: 12, ratio: 3.7, splitOffered: true, commands: [
  { command: 'npm test', times: 2, minutes: 12, sessionId: 's-run', callId: 'c1' },
  { command: 'npm run build', times: 1, minutes: 6, sessionId: 's-build', callId: 'c2' },
] }
const waited: OverEstimateRow = { ...over, task: 'ABC-1', title: null, workMin: 9, waitMin: 68, ratio: 0.9, splitOffered: false, commands: [] }

const leaks = (change: Partial<StatsLeaks> = {}): StatsLeaks => ({
  at: '2026-12-26T10:00:00Z',
  key: 'ABC',
  norms: DEFAULT_LEAK_NORMS,
  failed: {},
  start: { over: true, sessions: 165, median: 58_400 },
  reread: { over: true, reads: 1_240, repeats: 200, share: 16, files: [{ path: 'src/cart/Cart.tsx', repeats: 50 }] },
  loops: { over: true, count: 9, rows: [
    { sessionId: 's-loop', task: 'ABC-4', title: 'Cart totals', brief: 'Bash npm run build', error: 'error TS2322:\n  not assignable', times: 9, callId: 'c-loop' },
    { sessionId: 's-lone', task: null, title: null, brief: 'Read src/a.ts', error: 'gone', times: 4, callId: 'c-lone' },
  ] },
  ramp: { over: true, sessions: 96, count: 1, median: 54_700, rows: [{ sessionId: 's-ramp', task: null, title: null, tokens: 138_000 }] },
  overEstimate: { over: true, closed: 96, count: 1, rows: [over], waited: { count: 3, minutes: 200, rows: [waited] } },
  bigModel: { over: true, count: 1, cost: 2.84, limit: 0.9, rows: [{ task: 'ABC-4', title: 'Cart totals', estimateMin: 5, model: 'claude-opus-5-5', effort: 'xhigh', cost: 2.84, limit: 0.9 }] },
  hooks: { over: true, tokens: 640, rows: [
    { event: 'PostToolUse', text: 'Three problems', firings: 1_420, sessions: 88, tokens: 640, machines: ['pc'] },
    { event: 'SessionStart', text: 'Rules of the plugin', firings: 3, sessions: 3, tokens: 20, machines: null },
  ] },
  heavy: { over: true, calls: 4_830, count: 42, tokens: 1_400_000, rows: [{ name: 'Bash', what: 'npm test', calls: 42, avgTokens: 34_100, maxTokens: 61_800, tokens: 1_432_200 }] },
  unused: { over: true, sessions: 165, count: 2, postponed: [], kept: [], rows: [
    { kind: 'skill', name: 'video-planner', sessions: 165, called: 0, recountFrom: null },
    { kind: 'mcp', name: 'docs-search', sessions: 165, called: 1, recountFrom: null },
  ] },
  ...change,
})

const inventory = (change: Partial<LeaksInventory> = {}): LeaksInventory => ({
  at: '2026-12-26T10:00:00Z',
  norms: DEFAULT_LEAK_NORMS,
  machines: ['hub', 'pc'],
  missing: [],
  instructions: { over: true, bytes: 18_900, rows: [
    { kind: 'project', name: 'CLAUDE.md', bytes: 18_900, machines: null, sections: [{ title: 'Traps', bytes: 9_000 }, { title: '', bytes: 4_500 }] },
    { kind: 'memory', name: 'MEMORY.md', bytes: 4_000, machines: ['pc'], sections: [{ title: '', bytes: 4_000 }] },
  ] },
  hooks: [
    { level: 'project', event: 'PostToolUse', matcher: 'Edit|Write', command: 'node lint.mjs', machines: null },
    { level: 'user', event: 'Stop', matcher: null, command: 'node notify.mjs', machines: null },
  ],
  start: { machine: 'hub', sessionId: 's-new', at: '2026-12-26T09:00:00Z', tokens: 50_000, parts: [
    { kind: 'mcp', tokens: 20_000, items: [{ name: 'docs-search', tokens: 12_000 }, { name: 'tasks', tokens: 8_000 }] },
    { kind: 'system', tokens: 6_000, items: [] },
  ] },
  bigFiles: { over: true, count: 57, tally: true, rows: [{ path: 'src/cart/Cart.tsx', lines: 1_420, reads: 61, tokens: 412_000 }] },
  servers: {},
  ...change,
})

const NAMES = { hub: 'Server', pc: 'Workstation' }
const rows = (id: LeakId, from: StatsLeaks | null = leaks(), told: LeaksInventory | null = inventory()) => itemsOf(id, from, told, NAMES)
const factsOf = (item: Item) => Object.fromEntries(item.facts.map((fact) => [fact.label, fact.value]))
const pieces = (item: Item) => item.blocks.find((block): block is Extract<Block, { kind: 'pieces' }> => block.kind === 'pieces')!.pieces!
const kinds = (item: Item) => item.blocks.map((block) => block.kind)

beforeEach(() => setLanguage('en'))
afterEach(() => setLanguage('en'))

describe('the rows of a finding', () => {
  it('tells what the start is made of, and its servers lead to the barely used ones', () => {
    const [mcp, system] = rows('start')
    expect([mcp!.name, mcp!.value]).toEqual(['MCP servers', '≈20k'])
    expect(factsOf(mcp!)).toEqual({ Takes: '≈20k', 'Of the start': '40%', Inside: '2', Machine: 'Server' })
    expect(mcp!.blocks[0]).toEqual({ kind: 'unused', load: 'mcp' })
    expect(pieces(mcp!).map((piece) => [piece.name, piece.value, piece.share])).toEqual([['docs-search', '≈12k', 1], ['tasks', '≈8k', 8 / 12]])
    expect(kinds(system!)).toEqual(['note'])
  })

  it('has no way to the barely used servers when none is, nor without stats', () => {
    const skillOnly = leaks({ unused: { ...leaks().unused, rows: leaks().unused.rows.slice(0, 1) } })
    expect(kinds(rows('start', skillOnly)[0]!)).toEqual(['pieces'])
    expect(kinds(rows('start', null)[0]!)).toEqual(['pieces'])
  })

  it('leads from an instruction file of the start to that file on the machine of the start', () => {
    const file = { name: 'D:\\home\\CLAUDE.md', tokens: 3_000, opens: true as const }
    const start = { ...inventory().start!, parts: [{ kind: 'instructions' as const, tokens: 3_100, items: [file, { name: 'the date', tokens: 100 }] }] }
    const [instructions] = rows('start', leaks(), inventory({ start }))
    const [opens, date] = pieces(instructions!)
    expect([opens!.name, opens!.note, instructions!.place]).toEqual(['CLAUDE.md', 'D:\\home', 'CLAUDE.md'])
    expect(opens!.opens).toMatchObject({ name: 'CLAUDE.md', place: 'D:\\home', prompt: null, file: { machine: 'hub', ask: { kind: 'start', path: file.name } } })
    expect(date!.opens).toBeUndefined()
  })

  it('tells the size of an instruction file, its sections and where it is, and what the file itself will tell', () => {
    const [big, small] = rows('instructions')
    expect([big!.name, big!.place, big!.value]).toEqual(['CLAUDE.md', "the project's", '18.9 KB'])
    expect(factsOf(big!)).toEqual({ Size: '18.9 KB', Sections: '2', 'In 30 days': '', Machine: 'every one' })
    expect(big!.facts[2]!.read).toBe('grown')
    expect(big!.file).toEqual({ machine: null, ask: { kind: 'instructions', level: 'project', name: 'CLAUDE.md' } })
    expect(factsOf(small!)).toMatchObject({ Records: '', Machine: 'Workstation' })
    expect(small!.file).toEqual({ machine: 'pc', ask: { kind: 'instructions', level: 'memory', name: 'MEMORY.md' } })
  })

  it('gives a hook its whole text, its count, its tools and its machine, and where it is set up', () => {
    const [lint] = rows('hooks')
    expect(factsOf(lint!)).toEqual({ Fired: '1420 times', 'Per firing': '≈640', 'On tools': 'Edit, Write', Machine: 'Workstation' })
    expect(lint!.blocks).toMatchObject([
      { kind: 'text', text: 'Three problems' },
      { kind: 'text', text: 'node lint.mjs', code: true },
      { kind: 'open', item: { name: '.claude/settings.json', file: { machine: null, ask: { kind: 'settings', level: 'project' }, command: 'node lint.mjs' } } },
    ])
  })

  it('says a hook found in no settings may be a plugin’s, and puts those that added nothing apart, out of the prompt', () => {
    const [, plugin, quiet] = rows('hooks')
    expect(plugin!.blocks[1]).toEqual({ kind: 'note', text: t.leaks.window.notes.noSetUp })
    expect([quiet!.name, quiet!.group, quiet!.prompt]).toEqual(['Stop', 'Set up, added no text', null])
  })

  it('lists the hooks of the settings without stats, under no heading', () => {
    expect(rows('hooks', null).map((item) => [item.name, item.group])).toEqual([['PostToolUse', undefined], ['Stop', undefined]])
  })

  it('names a big file by its name over its folder, with its reads only where stats tell them', () => {
    const [file] = rows('bigFiles')
    expect([file!.name, file!.place, file!.value]).toEqual(['Cart.tsx', 'src/cart', '1420 lines'])
    expect(factsOf(file!)).toEqual({ Lines: '1420', Reads: '61', 'Read in all': '≈412k', 'In 30 days': '' })
    expect(file!.file).toEqual({ machine: null, ask: { kind: 'code', path: 'src/cart/Cart.tsx' } })
    const untold = inventory({ bigFiles: { over: true, count: 1, tally: false, rows: [{ path: 'main.ts', lines: 900, reads: null, tokens: null }] } })
    const [alone] = rows('bigFiles', null, untold)
    expect([alone!.name, alone!.place, Object.keys(factsOf(alone!))]).toEqual(['main.ts', '', ['Lines', 'Over the norm', 'In 30 days']])
  })

  it('tells the reread file its part of all the rereads', () => {
    const [file] = rows('reread')
    expect([file!.name, file!.place]).toEqual(['Cart.tsx', 'src/cart'])
    expect(factsOf(file!)).toEqual({ 'Read again': '50 times', 'Of all rereads': '25%' })
  })

  it('tells a loop its call, its error and its session, a lone session too', () => {
    const [build, lone] = rows('loops')
    expect([build!.name, build!.place, build!.value]).toEqual(['npm run build', 'ABC-4 Cart totals', '9 times'])
    expect(build!.blocks).toEqual([{ kind: 'loop', text: 'npm run build', error: 'error TS2322:\n  not assignable', call: { sessionId: 's-loop', callId: 'c-loop' } }])
    expect([build!.of, lone!.of]).toEqual([
      { task: 'ABC-4', title: 'Cart totals', sessionId: 's-loop', at: { call: 'c-loop' } },
      { task: null, title: null, sessionId: 's-lone', at: { call: 'c-lone' } },
    ])
    expect(lone!.place).toBe('no task')
  })

  it('tells a heavy answer its sizes, and a command too long for the head whole', () => {
    const [test] = rows('heavy')
    expect(factsOf(test!)).toEqual({ Times: '42', 'On average': '≈34k', Largest: '≈62k' })
    expect(test!.facts[1]!.tip).toBe('In all: ≈1.4M')
    expect(test!.blocks).toEqual([])
    const what = `npm test -- ${'src/cart/totals.test.ts '.repeat(4)}`
    const long = leaks({ heavy: { ...leaks().heavy, rows: [{ ...leaks().heavy.rows[0]!, what }] } })
    expect(rows('heavy', long)[0]!.blocks).toMatchObject([{ kind: 'text', text: what }])
  })

  it('tells a long ramp against the norm, the median in the tip', () => {
    const [ramp] = rows('ramp')
    expect(factsOf(ramp!)).toEqual({ 'By first edit': '138k', 'Over the norm': '+58k' })
    expect(ramp!.facts[0]!.tip).toContain('55k')
    expect([ramp!.name, ramp!.of!.sessionId]).toEqual(['no task', 's-ramp'])
  })

  it('names what is read of a row as it is opened', () => {
    expect([rows('ramp'), rows('reread'), rows('heavy')].map(([row]) => row!.inside)).toEqual([
      { finding: 'ramp', session: 's-ramp' },
      { finding: 'reread', path: 'src/cart/Cart.tsx' },
      { finding: 'heavy', name: 'Bash', what: 'npm test' },
    ])
    expect(rows('loops')[0]!.inside).toBeUndefined()
  })

  it('splits a task into its work and its wait, each command opening its own session at that command', () => {
    const [byWork] = rows('overEstimate')
    expect(factsOf(byWork!)).toEqual({ Estimate: '20 min', Work: '1 h 14 min', Waiting: '12 min', Over: '×3.7' })
    expect(byWork!.blocks[0]).toEqual({ kind: 'split', work: 74, wait: 12 })
    expect(pieces(byWork!).map((piece) => [piece.name, piece.note, piece.value, piece.chat!.sessionId, piece.chat!.at])).toEqual([
      ['npm test', '2 times', '12 min', 's-run', { call: 'c1' }],
      ['npm run build', undefined, '6 min', 's-build', { call: 'c2' }],
    ])
    expect(byWork!.blocks.at(-1)).toEqual({ kind: 'note', text: t.leaks.window.notes.split })
  })

  it('puts the tasks over only by the wait into a group of their own, and makes no groups without them', () => {
    expect(rows('overEstimate').map((item) => [item.name, item.group, item.value])).toEqual([
      ['ABC-4', 'Over by the work', '×3.7'],
      ['ABC-1', 'Over only by the wait', '1 h 08 min'],
    ])
    const workOnly = leaks({ overEstimate: { ...leaks().overEstimate, waited: { count: 0, minutes: 0, rows: [] } } })
    expect(rows('overEstimate', workOnly)[0]!.group).toBeUndefined()
  })

  it('tells a costly model its effort, its price and its share of the limit', () => {
    const [task] = rows('bigModel')
    expect(factsOf(task!)).toEqual({ Estimate: '5 min', Model: 'claude-opus-5-5', Effort: 'xhigh', Cost: '$2.84' })
    expect(task!.facts.at(-1)!.tip).toBe('Of the weekly limit: < 1%')
  })

  it('tells how much a barely used server takes, and a dash where the newest session had it not', () => {
    const [skill, mcp] = rows('unused')
    expect(factsOf(skill!)).toEqual({ Takes: '—', 'Loaded in': '165', Called: 'never' })
    expect(factsOf(mcp!)).toMatchObject({ Takes: '≈12k', Called: 'in 1 of 165' })
  })

  it('is empty, not broken, where nobody told the details', () => {
    const ids: LeakId[] = ['start', 'instructions', 'hooks', 'bigFiles', 'reread', 'ramp', 'loops', 'heavy', 'overEstimate', 'bigModel', 'unused']
    expect(ids.filter((id) => itemsOf(id, null, null, {}).length > 0)).toEqual([])
    expect(rows('start', leaks(), inventory({ start: null }))).toEqual([])
  })
})

it('counts what the finding found, not only what it lists', () => {
  const total = (id: LeakId, listed: number) => totalOf(id, leaks(), inventory(), listed)
  expect([total('bigFiles', 50), total('loops', 2), total('overEstimate', 2), total('heavy', 1)]).toEqual([57, 9, 4, 1])
})

describe('the prompt of a finding', () => {
  const prompt = (id: LeakId, items = rows(id), total = items.length) => promptOf({ id, project: 'Shop', sub: ['3 of 9', ' things went wrong'], norm: '×3', items, total })
  const listed = (text: string) => text.split('\n').filter((line) => line.startsWith('- '))

  it('names the project, the finding, the figure and the norm, and asks to change nothing before the person agrees', () => {
    expect(prompt('overEstimate').split('\n')).toEqual([
      'Leaks of the project Shop, the finding "Far over the estimate".',
      'Found: 3 of 9 things went wrong.',
      'The norm: Far over the estimate, times — ×3.',
      '',
      '- ABC-4 (Cart totals): estimated 20 min, worked 1 h 14 min, waited for commands 12 min, the longest command was "npm test", 12 min',
      '- ABC-1: estimated 20 min, worked 9 min, waited for commands 1 h 08 min',
      '',
      'Find out why it is so and suggest what to do. Change nothing until I agree.',
    ])
  })

  it.each<[LeakId, string]>([
    ['start', '- MCP servers: ≈20k tokens, the biggest docs-search ≈12k, tasks ≈8k'],
    ['instructions', "- CLAUDE.md (the project's): 18.9 KB, the biggest sections: Traps 9 KB, the text before the first heading 4.5 KB"],
    ['hooks', '- PostToolUse: on Edit, Write, only on Workstation, ≈640 tokens each time, 1420 times: "Three problems"'],
    ['bigFiles', '- src/cart/Cart.tsx: 1420 lines, read 61 times, ≈412k tokens'],
    ['reread', '- src/cart/Cart.tsx: read again 50 times unchanged'],
    ['loops', '- npm run build: 9 times in a row with the error "error TS2322: not assignable", ABC-4, session s-loop'],
    ['ramp', '- session s-ramp: 138k tokens before the first edit'],
    ['heavy', '- npm test: 42 times, ≈34k tokens on average, ≈62k at most'],
    ['bigModel', '- ABC-4 (Cart totals): estimated 5 min, model claude-opus-5-5 with effort xhigh, $2.84'],
    ['unused', '- skill video-planner: loaded in 165 sessions, called in 0'],
  ])('tells a row of %s by its path or key and its figures', (id, line) => {
    expect(listed(prompt(id))[0]).toBe(line)
  })

  it('holds one portion of the rows and the count of the rest, the unlisted ones included', () => {
    const [first] = rows('heavy')
    const many = Array.from({ length: 30 }, (_, index) => ({ ...first!, prompt: `call ${index}` }))
    const lines = listed(prompt('heavy', many, 37))
    expect(lines).toHaveLength(17)
    expect(lines.slice(-2)).toEqual(['- call 15', '- and 21 more'])
    expect(listed(prompt('heavy', many.slice(0, 16), 16)).at(-1)).toBe('- call 15')
  })

  it('does not count the hooks it leaves out among "more"', () => {
    expect(listed(prompt('hooks'))).toHaveLength(2)
  })

  it('cuts a text far too long for a line', () => {
    const long = leaks({ hooks: { ...leaks().hooks, rows: [{ ...leaks().hooks.rows[0]!, text: 'word '.repeat(400) }] } })
    expect(listed(prompt('hooks', rows('hooks', long)))[0]!.length).toBeLessThan(420)
  })

  it('is written in the language of the page', () => {
    setLanguage('ru')
    const text = prompt('overEstimate')
    expect(text.split('\n')[0]).toBe('Утечки проекта Shop, находка «Сильно дольше оценки».')
    expect(text).toContain('- ABC-1: оценка 20 мин, работа 9 мин, ожидание команд 1 ч 08 мин')
    expect(text.split('\n').at(-1)).toBe('Разберись, почему так, и предложи, что делать. Ничего не меняй, пока я не соглашусь.')
  })
})

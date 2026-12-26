import type {
  HookConfigRow,
  HookLevel,
  HookRow,
  InstructionRow,
  LeakId,
  LeakInsideOf,
  LeaksInventory,
  LoadKind,
  OnlyOn,
  OverEstimateRow,
  StartPart,
  StatsLeaks,
  UnusedRow,
} from '../../../src/stats/leaks.js'
import type { LeakFileAsk } from '../../../src/leaks/file-model.js'
import { formatTokens } from '../format.js'
import { t } from '../i18n/index.js'
import { formatRatio, formatShare, formatUsd, modelLabel } from '../stats/format.js'
import { LIST_PAGE } from '../ui/listPage.js'
import { approx, callText, loadTokens, machinesText, minutes } from './findings.js'
import type { ChatOf } from './TaskLink.js'

/** A cell over the content: `mark` — the colour of its part in the bar under the cells, `effort` — drawn as bars after the word. */
export interface ItemFact {
  label: string
  value: string
  tip?: string
  mark?: 'work' | 'wait'
  effort?: string
  /** Told by the row's file once it is read; `value` is empty. */
  read?: 'size' | 'sections' | 'grown'
}

/**
 * A line with a bar: what takes how much of the row. `chat` — pressed, it opens that chat, as `tip` says; `opens` — what
 * is inside that file.
 */
export interface Piece {
  name: string
  code?: boolean
  note?: string
  /** Of the longest bar, 0…1. */
  share: number
  value: string
  chat?: ChatOf
  tip?: string
  opens?: Item
}

/** A call by its session and its id in the transcript. */
export interface CallRef {
  sessionId: string
  callId: string
}

export type Block =
  /**
   * `first` — how many show before "Show N smaller"; `hold` keeps their room and the button's, so what stands under a
   * short list does not move. `pieces` `null` — still being read.
   */
  | { kind: 'pieces'; title: string; pieces: Piece[] | null; first: number; tone?: 'wait'; hold?: boolean }
  /** How the answer of a call begins, from the session's transcript; `call` `null` — which one is still being read. */
  | { kind: 'answer'; title: string; call: CallRef | null }
  /** The whole call and error of a loop from the transcript, `text` and `error` — as Tally cut them — until it comes. */
  | { kind: 'loop'; text: string; error: string; call: CallRef }
  /** `hold` keeps the room of three lines, so what stands under a short text does not move. */
  | { kind: 'text'; title: string; text: string; code?: boolean; hold?: boolean }
  | { kind: 'split'; work: number; wait: number }
  | { kind: 'note'; text: string; title?: string }
  /** The way to "Connected but barely used". */
  | { kind: 'unused'; load: LoadKind }
  /** The way to a file, shown in the row's place with a way back. */
  | { kind: 'open'; text: string; item: Item }

/** A file read when its row is opened (BTN-2523): what it is made of, how it grew and its text. */
export interface ItemFile {
  /** The machine to ask; `null` — any that has the project. */
  machine: string | null
  ask: LeakFileAsk
  /** A hook's command: the line of the settings the text opens at. */
  command?: string
}

/** A row of a finding: its line in the list, what is inside it and its line of the prompt. */
export interface Item {
  key: string
  name: string
  code?: boolean
  /** The one fact under the name: a file's folder, a task's title. */
  place: string
  value: string
  /** The heading the row stands under; rows of one group stand together. */
  group?: string
  facts: ItemFact[]
  /** The task and the chat its buttons open. */
  of?: ChatOf
  /** Shown over the blocks. */
  file?: ItemFile
  /** What the window reads when the row is opened; `withInside` adds it to the facts and the blocks. */
  inside?: LeakInsideOf
  blocks: Block[]
  /** `null` — the prompt leaves it out. */
  prompt: string | null
}

export type Names = Readonly<Record<string, string>>

/** A long text of the prompt's line: the session finds the rest itself. */
const PROMPT_TEXT = 300
const PROMPT_PARTS = 3
/** A command over this many characters is cut in the window's head, so it stands whole under its calls. */
const LONG_NAME = 60

/** The events that fire on a tool: only there a matcher names tools. */
const TOOL_EVENTS = ['PreToolUse', 'PostToolUse', 'PostToolUseFailure', 'PermissionRequest']

const joined = (...parts: (string | null)[]): string => parts.filter((part) => part !== null && part !== '').join(', ')

/** A text on one line, cut only where it is far too long for a prompt. */
function short(text: string): string {
  const line = text.replace(/\s+/g, ' ').trim()
  return line.length > PROMPT_TEXT ? `${line.slice(0, PROMPT_TEXT)}…` : line
}

const SETTINGS_FILES: Record<HookLevel, string> = { user: '~/.claude/settings.json', project: '.claude/settings.json' }

/** A path as its name and its folder, one of Windows too. */
function splitPath(path: string): { name: string; folder: string } {
  const at = Math.max(path.lastIndexOf('/'), path.lastIndexOf('\\'))
  return at < 0 ? { name: path, folder: '' } : { name: path.slice(at + 1), folder: path.slice(0, at) }
}

const machineFact = (machines: OnlyOn, names: Names): ItemFact => {
  const value = machines === null ? t.leaks.window.everyMachine : machinesText(machines, names)
  return { label: t.leaks.window.facts.machine, value, tip: value }
}

const readFact = (read: NonNullable<ItemFact['read']>): ItemFact => ({ label: t.leaks.window.facts[read], value: '', read })

/** The memory's index has no headings: its parts are its records. */
const recordsFact = (): ItemFact => ({ ...readFact('sections'), label: t.leaks.window.facts.records })

/** A file inside a row, no row of the list itself. */
const innerFile = (name: string, place: string, facts: ItemFact[], file: ItemFile): Item => ({ key: `${file.ask.kind}|${place}|${name}`, name, code: true, place, value: '', facts, file, blocks: [], prompt: null })

/** An instruction file of a session's start, by its path there. */
function startFile(path: string, tokens: number, machine: string): Item {
  const { name, folder } = splitPath(path)
  return innerFile(name, folder, [{ label: t.leaks.window.facts.takes, value: approx(tokens) }, readFact('size'), name === 'MEMORY.md' ? recordsFact() : readFact('sections'), readFact('grown')], { machine, ask: { kind: 'start', path } })
}

/** A file the memory's index leads to. */
export const memoryFile = (name: string, machine: string | null): Item =>
  innerFile(name, t.leaks.instructions.kinds.memory, [readFact('size'), readFact('grown')], { machine, ask: { kind: 'memory', name } })

const settingsFile = (hook: HookConfigRow, names: Names): Item =>
  innerFile(SETTINGS_FILES[hook.level], t.leaks.hooks.levels[hook.level], [readFact('size'), readFact('grown'), machineFact(hook.machines, names)], {
    machine: hook.machines?.[0] ?? null,
    ask: { kind: 'settings', level: hook.level },
    command: hook.command,
  })

const overNorm = (value: number, norm: number, text: (value: number) => string): ItemFact => ({
  label: t.leaks.window.facts.overNorm,
  value: value > norm ? `+${text(value - norm)}` : t.leaks.window.notOver,
})

export const piecesOf = <T,>(rows: readonly T[], size: (row: T) => number, piece: (row: T) => Omit<Piece, 'share'>): Piece[] => {
  const longest = Math.max(1, ...rows.map(size))
  return rows.map((row) => ({ ...piece(row), share: size(row) / longest }))
}

function startPiece({ name, tokens, opens }: StartPart['items'][number], machine: string): Omit<Piece, 'share'> {
  const piece = { name, code: true, value: approx(tokens) }
  if (opens !== true) return piece
  const file = startFile(name, tokens, machine)
  return { ...piece, name: file.name, note: file.place, opens: file }
}

function startItem(part: StartPart, inventory: LeaksInventory, unused: readonly UnusedRow[], names: Names): Item {
  const { facts, groups, parts, notes, prompt } = t.leaks.window
  const { start } = inventory
  const load = part.kind === 'mcp' ? 'mcp' : part.kind === 'skills' ? 'skill' : null
  const blocks: Block[] = [
    part.items.length === 0
      ? { kind: 'note', text: part.kind === 'other' ? notes.other : notes.whole }
      : { kind: 'pieces', title: parts.inside, first: LIST_PAGE, pieces: piecesOf(part.items, (item) => item.tokens, (item) => startPiece(item, start!.machine)) },
  ]
  if (load !== null && unused.some((row) => row.kind === load)) blocks.unshift({ kind: 'unused', load })
  return {
    key: part.kind,
    name: t.leaks.start.parts[part.kind],
    place: part.items[0] === undefined ? '' : part.kind === 'instructions' ? splitPath(part.items[0].name).name : part.items[0].name,
    value: approx(part.tokens),
    group: groups.newest,
    facts: [
      { label: facts.takes, value: approx(part.tokens) },
      { label: facts.ofStart, value: formatShare((part.tokens * 100) / Math.max(1, start!.tokens)) },
      { label: facts.items, value: part.items.length === 0 ? '—' : String(part.items.length) },
      { label: facts.machine, value: machinesText([start!.machine], names) },
    ],
    blocks,
    prompt: prompt.start(t.leaks.start.parts[part.kind], approx(part.tokens), part.items.slice(0, PROMPT_PARTS).map((item) => `${item.name} ${approx(item.tokens)}`).join(', ')),
  }
}

function instructionItem(row: InstructionRow, names: Names): Item {
  const { facts, prompt } = t.leaks.window
  const kind = t.leaks.instructions.kinds[row.kind]
  const titled = (title: string) => (title === '' ? t.leaks.instructions.intro : title)
  const split = row.sections.length > 1
  const sections = split ? row.sections.slice(0, PROMPT_PARTS).map((section) => `${titled(section.title)} ${t.leaks.kb(section.bytes)}`).join(', ') : ''
  return {
    key: `${row.kind}|${row.name}|${row.bytes}`,
    name: row.name,
    code: true,
    place: kind,
    value: t.leaks.kb(row.bytes),
    facts: [
      { label: facts.size, value: t.leaks.kb(row.bytes) },
      row.kind === 'memory' ? recordsFact() : { label: facts.sections, value: split ? String(row.sections.length) : '—' },
      readFact('grown'),
      machineFact(row.machines, names),
    ],
    file: { machine: row.machines?.[0] ?? null, ask: { kind: 'instructions', level: row.kind, name: row.name } },
    blocks: [],
    prompt: `${prompt.named(row.name, joined(kind, row.machines === null ? null : prompt.onlyOn(machinesText(row.machines, names))))}: ${prompt.instructions(t.leaks.kb(row.bytes), sections)}`,
  }
}

const overlaps = (a: OnlyOn, b: OnlyOn): boolean => a === null || b === null || a.some((machine) => b.includes(machine))

/** `Edit|Write` as a person lists it; `null` — the event is not about tools. */
function toolsOf(event: string, matchers: readonly (string | null)[]): string | null {
  if (!TOOL_EVENTS.includes(event)) return null
  if (matchers.length === 0) return t.leaks.window.unknown
  if (matchers.includes(null)) return t.leaks.hooks.everyTool
  return [...new Set(matchers.flatMap((matcher) => matcher!.split('|')))].join(', ')
}

const setUpBlocks = (hook: HookConfigRow, names: Names): Block[] => [
  { kind: 'text', title: t.leaks.window.parts.setUp(t.leaks.hooks.levels[hook.level], toolsOf(hook.event, [hook.matcher])), text: hook.command, code: true },
  { kind: 'open', text: t.leaks.window.file.openSettings, item: settingsFile(hook, names) },
]

function firedItem(row: HookRow, index: number, inventory: LeaksInventory | null, names: Names): Item {
  const { facts, parts, notes, prompt, times, noTools } = t.leaks.window
  const setUp = (inventory?.hooks ?? []).filter((hook) => hook.event === row.event && overlaps(hook.machines, row.machines))
  const tools = toolsOf(row.event, setUp.map((hook) => hook.matcher))
  return {
    key: `${row.event}|${index}`,
    name: row.event,
    place: times(row.firings),
    value: approx(row.tokens),
    facts: [
      { label: facts.fired, value: times(row.firings) },
      { label: facts.adds, value: approx(row.tokens) },
      { label: facts.tools, value: tools ?? noTools, ...(tools === null ? {} : { tip: tools }) },
      machineFact(row.machines, names),
    ],
    blocks: [
      { kind: 'text', title: parts.adds, text: row.text },
      ...setUp.flatMap((hook) => setUpBlocks(hook, names)),
      ...(inventory !== null && setUp.length === 0 ? [{ kind: 'note' as const, text: notes.noSetUp }] : []),
    ],
    prompt: `${row.event}: ${joined(
      setUp.length === 0 || tools === null ? null : prompt.onTools(tools),
      row.machines === null ? null : prompt.onlyOn(machinesText(row.machines, names)),
      prompt.hook(approx(row.tokens), row.firings, short(row.text)),
    )}`,
  }
}

/** A hook of the settings on an event no text came from: with stats off, every hook. */
function setUpItem(hook: HookConfigRow, index: number, group: string | undefined, names: Names): Item {
  const { facts, noTools } = t.leaks.window
  const tools = toolsOf(hook.event, [hook.matcher])
  return {
    key: `set-up|${index}`,
    name: hook.event,
    place: t.leaks.hooks.levels[hook.level],
    value: '',
    ...(group === undefined ? {} : { group }),
    facts: [
      { label: facts.tools, value: tools ?? noTools, ...(tools === null ? {} : { tip: tools }) },
      machineFact(hook.machines, names),
    ],
    blocks: setUpBlocks(hook, names),
    prompt: null,
  }
}

function hookItems(leaks: StatsLeaks | null, inventory: LeaksInventory | null, names: Names): Item[] {
  const fired = leaks?.hooks.rows ?? []
  const quiet = (inventory?.hooks ?? []).filter((hook) => !fired.some((row) => row.event === hook.event && overlaps(row.machines, hook.machines)))
  const group = leaks === null ? undefined : t.leaks.window.groups.setUp
  return [...fired.map((row, index) => firedItem(row, index, inventory, names)), ...quiet.map((hook, index) => setUpItem(hook, index, group, names))]
}

/** A task's row begins alike in every finding: its key and title, or a session that had none. */
const taskHead = (of: ChatOf): Pick<Item, 'name' | 'place' | 'of'> => ({
  name: of.task ?? t.leaks.advice.noTask,
  place: of.title ?? '',
  of,
})

/** A task in the prompt; a session without one is found by its id. */
const taskNamed = ({ task, title, sessionId }: ChatOf): string => {
  const { named, session } = t.leaks.window.prompt
  if (task !== null) return named(task, title)
  return sessionId === undefined ? t.leaks.advice.noTask : session(sessionId)
}

function overEstimateItem(row: OverEstimateRow, waited: boolean, group: string | undefined): Item {
  const { facts, parts, notes, prompt, openCall, times } = t.leaks.window
  const of: ChatOf = { task: row.task, title: row.title }
  const longest = row.commands[0]
  return {
    ...taskHead(of),
    key: row.task,
    value: waited ? minutes(row.waitMin) : formatRatio(row.ratio),
    ...(group === undefined ? {} : { group }),
    facts: [
      { label: facts.estimate, value: minutes(row.estimateMin) },
      { label: facts.work, value: minutes(row.workMin), mark: 'work' },
      { label: facts.waiting, value: row.waitMin === 0 ? '—' : minutes(row.waitMin), mark: 'wait' },
      { label: facts.ratio, value: formatRatio(row.ratio) },
    ],
    blocks: [
      { kind: 'split', work: row.workMin, wait: row.waitMin },
      row.commands.length === 0
        ? { kind: 'note', title: parts.commands, text: notes.noCommands }
        : {
            kind: 'pieces',
            title: parts.commands,
            first: LIST_PAGE,
            tone: 'wait',
            pieces: piecesOf(row.commands, (each) => each.minutes, (each) => ({
              name: each.command,
              code: true,
              ...(each.times > 1 ? { note: times(each.times) } : {}),
              value: minutes(each.minutes),
              chat: { ...of, sessionId: each.sessionId, at: { call: each.callId } },
              tip: openCall,
            })),
          },
      ...(row.splitOffered ? [{ kind: 'note' as const, text: notes.split }] : []),
    ],
    prompt: `${taskNamed(of)}: ${joined(
      prompt.estimate(minutes(row.estimateMin), minutes(row.workMin), row.waitMin === 0 ? null : minutes(row.waitMin)),
      longest === undefined ? null : prompt.command(short(longest.command), minutes(longest.minutes)),
    )}`,
  }
}

export function unusedItem(row: UnusedRow, inventory: LeaksInventory | null): Item {
  const { facts, prompt } = t.leaks.window
  const { kinds, never, calledIn, sizeTip } = t.leaks.unused
  const size = loadTokens(inventory?.start ?? null, row.kind, row.name)
  return {
    key: `${row.kind}\n${row.name}`,
    name: row.name,
    place: kinds[row.kind],
    value: size === null ? '—' : approx(size),
    facts: [
      { label: facts.takes, value: size === null ? '—' : approx(size), tip: sizeTip },
      { label: facts.loaded, value: String(row.sessions) },
      { label: facts.called, value: row.called === 0 ? never : calledIn(row.called, row.sessions) },
    ],
    blocks: [],
    prompt: `${kinds[row.kind]} ${row.name}: ${prompt.unused(row.sessions, row.called, size === null ? null : approx(size))}`,
  }
}

/**
 * The rows of a finding's window, the worst first, each with what is inside it (BTN-2522), from what the page already
 * read: Tally's findings (`leaks`, `null` — off) and the machines' files (`inventory`). What a row with `inside` reads as
 * it is opened is added by `withInside`.
 */
export function itemsOf(id: LeakId, leaks: StatsLeaks | null, inventory: LeaksInventory | null, names: Names): Item[] {
  const { facts, parts, prompt, lines, times, groups, tips } = t.leaks.window
  const norms = leaks?.norms ?? inventory?.norms
  if (norms === undefined) return []
  switch (id) {
    case 'start':
      return inventory?.start == null ? [] : inventory.start.parts.map((part) => startItem(part, inventory, leaks?.unused.rows ?? [], names))
    case 'instructions':
      return (inventory?.instructions.rows ?? []).map((row) => instructionItem(row, names))
    case 'hooks':
      return hookItems(leaks, inventory, names)
    case 'bigFiles':
      return (inventory?.bigFiles.rows ?? []).map((row) => {
        const { name, folder } = splitPath(row.path)
        return {
          key: row.path,
          name,
          code: true,
          place: folder,
          value: lines(row.lines),
          facts: [
            { label: facts.lines, value: String(row.lines) },
            ...(row.reads === null
              ? [overNorm(row.lines, norms.fileLines, String)]
              : [{ label: facts.reads, value: String(row.reads) }, { label: facts.readInAll, value: approx(row.tokens ?? 0) }]),
            readFact('grown'),
          ],
          file: { machine: null, ask: { kind: 'code', path: row.path } },
          blocks: [],
          prompt: `${row.path}: ${joined(prompt.bigFile(row.lines), row.reads === null ? null : prompt.read(row.reads, approx(row.tokens ?? 0)))}`,
        }
      })
    case 'reread':
      return (leaks?.reread.files ?? []).map((row) => {
        const { name, folder } = splitPath(row.path)
        return {
          key: row.path,
          name,
          code: true,
          place: folder,
          value: times(row.repeats),
          facts: [
            { label: facts.again, value: times(row.repeats) },
            { label: facts.ofRepeats, value: formatShare((row.repeats * 100) / Math.max(1, leaks!.reread.repeats)) },
          ],
          inside: { finding: 'reread', path: row.path },
          blocks: [],
          prompt: `${row.path}: ${prompt.again(row.repeats)}`,
        }
      })
    case 'ramp':
      return (leaks?.ramp.rows ?? []).map((row, index) => {
        const of: ChatOf = { task: row.task, title: row.title, sessionId: row.sessionId }
        return {
          ...taskHead(of),
          key: `${row.sessionId}|${index}`,
          value: formatTokens(row.tokens),
          facts: [
            { label: facts.held, value: formatTokens(row.tokens), ...(leaks!.ramp.median === null ? {} : { tip: tips.median(formatTokens(leaks!.ramp.median)) }) },
            overNorm(row.tokens, norms.rampTokens, formatTokens),
          ],
          inside: { finding: 'ramp', session: row.sessionId },
          blocks: [],
          prompt: `${taskNamed(of)}: ${joined(prompt.ramp(formatTokens(row.tokens)), row.task === null ? null : prompt.session(row.sessionId))}`,
        }
      })
    case 'loops':
      return (leaks?.loops.rows ?? []).map((row, index) => {
        const of: ChatOf = { task: row.task, title: row.title, sessionId: row.sessionId, at: { call: row.callId } }
        const call = callText(row.brief)
        return {
          key: `${row.sessionId}|${index}`,
          name: call,
          code: true,
          place: row.task === null ? t.leaks.advice.noTask : [row.task, row.title].filter((part) => part !== null).join(' '),
          value: times(row.times),
          of,
          facts: [
            { label: facts.inRow, value: times(row.times) },
            { label: facts.tool, value: row.brief.split(' ')[0] ?? '' },
          ],
          blocks: [{ kind: 'loop', text: call, error: row.error, call: { sessionId: row.sessionId, callId: row.callId } }],
          prompt: `${short(call)}: ${joined(prompt.loop(row.times, short(row.error)), row.task, prompt.session(row.sessionId))}`,
        }
      })
    case 'heavy':
      return (leaks?.heavy.rows ?? []).map((row) => {
        const what = callText(row.what)
        return {
          key: `${row.name}|${row.what}`,
          name: what,
          code: true,
          place: times(row.calls),
          value: approx(row.avgTokens),
          facts: [
            { label: facts.times, value: String(row.calls) },
            { label: facts.average, value: approx(row.avgTokens), tip: tips.inAll(approx(row.tokens)) },
            { label: facts.largest, value: approx(row.maxTokens) },
          ],
          inside: { finding: 'heavy', name: row.name, what: row.what },
          blocks: what.length > LONG_NAME ? [{ kind: 'text', title: parts.call, text: what, code: true }] : [],
          prompt: `${short(what)}: ${prompt.heavy(row.calls, approx(row.avgTokens), approx(row.maxTokens))}`,
        }
      })
    case 'overEstimate': {
      const { rows, waited } = leaks?.overEstimate ?? { rows: [], waited: { rows: [] } }
      const grouped = waited.rows.length > 0
      return [
        ...rows.map((row) => overEstimateItem(row, false, grouped ? groups.byWork : undefined)),
        ...waited.rows.map((row) => overEstimateItem(row, true, groups.byWait)),
      ]
    }
    case 'bigModel':
      return (leaks?.bigModel.rows ?? []).map((row) => {
        const of: ChatOf = { task: row.task, title: row.title }
        const model = modelLabel(row.model)
        return {
          ...taskHead(of),
          key: row.task,
          value: formatUsd(row.cost),
          facts: [
            { label: facts.estimate, value: minutes(row.estimateMin) },
            { label: facts.model, value: model, tip: model },
            { label: facts.effort, value: row.effort, effort: row.effort },
            { label: facts.cost, value: formatUsd(row.cost), ...(row.limit === null ? {} : { tip: t.leaks.bigModel.limitTip(formatShare(row.limit)) }) },
          ],
          blocks: [],
          prompt: `${taskNamed(of)}: ${prompt.bigModel(minutes(row.estimateMin), model, row.effort, formatUsd(row.cost))}`,
        }
      })
    case 'unused':
      return (leaks?.unused.rows ?? []).map((row) => unusedItem(row, inventory))
  }
}

/** How many the finding counted: the list may name only the worst of them. */
export function totalOf(id: LeakId, leaks: StatsLeaks | null, inventory: LeaksInventory | null, listed: number): number {
  const counted: Partial<Record<LeakId, number | undefined>> = {
    bigFiles: inventory?.bigFiles.count,
    ramp: leaks?.ramp.count,
    loops: leaks?.loops.count,
    overEstimate: leaks === null ? undefined : leaks.overEstimate.count + leaks.overEstimate.waited.count,
    bigModel: leaks?.bigModel.count,
  }
  return Math.max(listed, counted[id] ?? 0)
}

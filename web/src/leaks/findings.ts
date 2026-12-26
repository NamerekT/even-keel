import {
  EVERY_MESSAGE_EVENTS,
  isInventoryLeak,
  LEAK_SECTIONS,
  startOver,
  type HookConfigRow,
  type LeakId,
  type LeakNormKey,
  type LeaksInventory,
  type LoadKind,
  type OnlyOn,
  type StartBreakdown,
  type StatsLeaks,
} from '../../../src/stats/leaks.js'
import { formatTokens } from '../format.js'
import { say, t } from '../i18n/index.js'
import { formatDuration, formatShare, formatUsd } from '../stats/format.js'
import { isTokenNorm } from './norms.js'

/** A piece of a finding's line: text, a command or a path in mono, a mark in the accent with its tip, a task's key. */
export type Part = string | { code: string } | { accent: string; tip: string } | { task: string }

/** A line that names a task, its key a part of its own wherever the language puts it. */
function taskLine(line: (task: string) => string, task: string): Part[] {
  const [before = '', after = ''] = line('\n').split('\n')
  return [before, { task }, after].filter((part) => part !== '')
}

export interface FindingRow {
  id: LeakId
  over: boolean
  /** Nothing to judge by in the period: no sessions, no reads, or Tally did not count it (`line` says why). */
  noData: boolean
  value: string
  caption: string
  line: Part[]
  /** A secondary fact of the figure, shown on pointing. */
  tip?: string
}

/** The norm each finding is judged by: "Change the norm" opens the Norms on its line. */
export const NORM_OF: Record<LeakId, LeakNormKey> = {
  start: 'startTokens',
  reread: 'rereadShare',
  ramp: 'rampTokens',
  loops: 'loopRepeats',
  overEstimate: 'overEstimate',
  bigModel: 'smallTaskMinutes',
  hooks: 'hookTokens',
  heavy: 'heavyTokens',
  instructions: 'instructionBytes',
  bigFiles: 'fileLines',
  unused: 'unusedShare',
}

export function normText(key: LeakNormKey, value: number): string {
  if (isTokenNorm(key)) return formatTokens(value)
  if (key === 'instructionBytes') return t.leaks.kb(value)
  if (key === 'rereadShare' || key === 'unusedShare') return t.units.percent(String(value))
  if (key === 'overEstimate') return `×${value}`
  if (key === 'smallTaskMinutes') return formatDuration(value * 60)
  return String(value)
}

/** A call as the transcript briefs it, `Bash <command>`: the command alone reads better. */
export const callText = (brief: string): string => brief.replace(/^Bash /, '')

export const minutes = (value: number): string => formatDuration(value * 60)

/** Tokens Tally estimated from characters. */
export const approx = (tokens: number): string => `≈${formatTokens(tokens)}`

/**
 * What an MCP server or a skill takes at the start of the newest session (the start breakdown, BTN-2031): `null` — it
 * was not there, or the machines told no breakdown.
 */
export function loadTokens(start: StartBreakdown | null, kind: LoadKind, name: string): number | null {
  const part = start?.parts.find((each) => each.kind === (kind === 'mcp' ? 'mcp' : 'skills'))
  return part?.items.find((item) => item.name === name)?.tokens ?? null
}

/** The machines a hook fired on, by the names the page knows them by. */
export const machinesText = (machines: readonly string[], names: Readonly<Record<string, string>>): string =>
  machines.map((id) => names[id] ?? id).join(', ')

type Names = Readonly<Record<string, string>>

const onlyMark = (machines: OnlyOn, names: Names, tip: string): Part[] => (machines === null ? [] : [' ', { accent: t.leaks.hooks.only(machinesText(machines, names)), tip }])

/** The hooks that fire at every prompt or tool call, as the machines' settings have them. */
export const everyMessageHooks = (inventory: LeaksInventory): HookConfigRow[] => inventory.hooks.filter((hook) => EVERY_MESSAGE_EVENTS.includes(hook.event))

/** A finding Even Keel counts from the machines' files, Tally or not; the start and hooks when Tally is off. */
function inventoryFindingOf(id: LeakId, inventory: LeaksInventory, names: Names): FindingRow | null {
  const norm = (key: LeakNormKey) => normText(key, inventory.norms[key])
  switch (id) {
    case 'start': {
      const { start } = inventory
      return {
        id, over: startOver(inventory), noData: start === null, value: start === null ? '—' : formatTokens(start.tokens),
        caption: t.leaks.start.caption(norm('startTokens')), line: [t.leaks.start.newest],
      }
    }
    case 'hooks': {
      const count = everyMessageHooks(inventory).length
      return { id, over: false, noData: false, value: String(count), caption: t.leaks.hooks.configuredCaption, line: [t.leaks.hooks.configured(count)] }
    }
    case 'instructions': {
      const { over, bytes, rows } = inventory.instructions
      const biggest = rows[0]
      if (biggest === undefined) return { id, over, noData: true, value: '—', caption: t.leaks.instructions.caption(norm('instructionBytes')), line: [t.leaks.instructions.about] }
      const section = biggest.sections[0]
      const sectionName = section === undefined || biggest.sections.length < 2 ? null : section.title === '' ? t.leaks.instructions.intro : section.title
      return {
        id, over, noData: false, value: t.leaks.kb(bytes ?? 0), caption: t.leaks.instructions.caption(norm('instructionBytes')),
        line: [{ code: biggest.name }, ` ${t.leaks.instructions.line(t.leaks.instructions.kinds[biggest.kind], sectionName)}`, ...onlyMark(biggest.machines, names, t.leaks.instructions.onlyTip)],
      }
    }
    case 'bigFiles': {
      const { over, count, rows } = inventory.bigFiles
      const worst = rows[0]
      const line: Part[] = worst === undefined
        ? [t.leaks.bigFiles.about]
        : [{ code: worst.path }, ` ${worst.reads === null ? t.leaks.bigFiles.line(worst.lines) : t.leaks.bigFiles.lineRead(worst.lines, worst.reads, approx(worst.tokens ?? 0))}`]
      return { id, over, noData: false, value: String(count), caption: t.leaks.bigFiles.caption(count, norm('fileLines')), line }
    }
    default:
      return null
  }
}

function findingOf(id: LeakId, leaks: StatsLeaks, inventory: LeaksInventory | null, names: Names): FindingRow | null {
  const norm = (key: LeakNormKey) => normText(key, leaks.norms[key])
  const failed = isInventoryLeak(id) ? undefined : leaks.failed?.[id]
  if (failed !== undefined) return { id, over: false, noData: true, value: '—', caption: t.leaks.noData, line: [say(failed)] }
  switch (id) {
    case 'unused': {
      const { over, sessions, count, rows } = leaks.unused
      const start = inventory?.start ?? null
      const sizes = rows.map((row) => loadTokens(start, row.kind, row.name))
      const known = sizes.some((size) => size !== null)
      const worst = rows[0]
      return {
        id, over, noData: sessions === 0, value: String(count),
        caption: known ? t.leaks.unused.caption(approx(sizes.reduce<number>((sum, size) => sum + (size ?? 0), 0))) : t.leaks.unused.captionNorm(norm('unusedShare')),
        line: worst === undefined ? [t.leaks.unused.about] : [{ code: worst.name }, ` ${t.leaks.unused.line(worst.called, worst.sessions)}`],
      }
    }
    case 'start': {
      const { over, sessions, median } = leaks.start
      return { id, over, noData: median === null, value: median === null ? '—' : formatTokens(median), caption: t.leaks.start.caption(norm('startTokens')), line: [t.leaks.start.line(sessions)] }
    }
    case 'reread': {
      const { over, reads, repeats, share, files } = leaks.reread
      const worst = files[0]
      return {
        id, over, noData: share === null, value: formatShare(share), caption: t.leaks.reread.caption(repeats, reads),
        line: worst === undefined ? [t.leaks.reread.line] : [{ code: worst.path }, ` ${t.leaks.reread.worst(worst.repeats)}`],
      }
    }
    case 'ramp': {
      const { over, sessions, count, rows } = leaks.ramp
      const worst = rows[0]
      const lineOf = (task: string) => t.leaks.ramp.line(task, formatTokens(worst!.tokens))
      return {
        id, over, noData: sessions === 0, value: String(count), caption: t.leaks.ramp.caption(count, norm('rampTokens')),
        line: worst === undefined ? [t.leaks.ramp.about] : worst.task === null ? [lineOf(t.leaks.ramp.noTask)] : taskLine(lineOf, worst.task),
      }
    }
    case 'loops': {
      const { over, count, rows } = leaks.loops
      const worst = rows[0]
      return {
        id, over, noData: false, value: String(count), caption: `${t.leaks.loops.count(count)} ${t.leaks.loops.caption(leaks.norms.loopRepeats)}`,
        line: worst === undefined ? [t.leaks.loops.about] : [{ code: callText(worst.brief) }, ` ${t.leaks.loops.line(worst.times)}`],
      }
    }
    case 'overEstimate': {
      const { over, closed, count, rows, waited } = leaks.overEstimate
      const { about, line: worked, waitedLine, caption, waitedCaption, split, splitTip } = t.leaks.overEstimate
      if (count === 0 && waited.count > 0) {
        const worst = waited.rows[0]
        const line = worst === undefined ? [about] : taskLine((task) => waitedLine(task, minutes(worst.estimateMin), minutes(worst.waitMin)), worst.task)
        return { id, over, noData: false, value: String(waited.count), caption: waitedCaption(closed), line }
      }
      const worst = rows[0]
      const line: Part[] = worst === undefined ? [about] : taskLine((task) => worked(task, minutes(worst.estimateMin), minutes(worst.workMin)), worst.task)
      if (worst?.splitOffered) line.push(' ', { accent: split, tip: splitTip })
      return { id, over, noData: closed === 0, value: String(count), caption: caption(closed), line }
    }
    case 'bigModel': {
      const { over, count, cost, limit } = leaks.bigModel
      return {
        id, over, noData: false, value: formatUsd(cost), caption: t.leaks.bigModel.caption,
        line: [count === 0 ? t.leaks.bigModel.about : t.leaks.bigModel.line(count, norm('smallTaskMinutes'))],
        ...(limit === null ? {} : { tip: t.leaks.bigModel.limitTip(formatShare(limit)) }),
      }
    }
    case 'hooks': {
      const { over, tokens, rows } = leaks.hooks
      const worst = rows[0]
      const line: Part[] = worst === undefined ? [t.leaks.hooks.about] : [{ code: worst.event }, ` ${t.leaks.hooks.line(worst.firings)}`]
      if (worst !== undefined && worst.machines !== null) line.push(' ', { accent: t.leaks.hooks.only(machinesText(worst.machines, names)), tip: t.leaks.hooks.onlyTip })
      return { id, over, noData: tokens === null, value: tokens === null ? '—' : approx(tokens), caption: t.leaks.hooks.caption, line }
    }
    case 'heavy': {
      const { over, calls, count, rows } = leaks.heavy
      const worst = rows[0]
      return {
        id, over, noData: calls === 0, value: String(count), caption: t.leaks.heavy.caption(count, norm('heavyTokens')),
        line: worst === undefined ? [t.leaks.heavy.about] : [{ code: worst.what }, ` ${t.leaks.heavy.line(approx(worst.avgTokens))}`],
      }
    }
    default:
      return null
  }
}

/**
 * Every finding in the page's order, its section's and its own: Tally's while it answers, Even Keel's own from the
 * machines' files (`inventory`) — those alone, the start and the hooks among them, when it does not. `names` — the
 * machines' names by id.
 */
export function findingRows(leaks: StatsLeaks | null, inventory: LeaksInventory | null, names: Names = {}): FindingRow[] {
  return LEAK_SECTIONS.flatMap((section) =>
    section.leaks.flatMap((id) => {
      const row = isInventoryLeak(id) || leaks === null ? (inventory === null ? null : inventoryFindingOf(id, inventory, names)) : findingOf(id, leaks, inventory, names)
      return row === null ? [] : [row]
    }),
  )
}

/** The project the page looks at: the one last picked, while it is there and shown; else the first shown. */
export function pickProject(projects: readonly string[], tests: ReadonlySet<string>, includeTests: boolean, stored: string | null): string | null {
  const shown = projects.filter((id) => includeTests || !tests.has(id))
  return stored !== null && shown.includes(stored) ? stored : (shown[0] ?? null)
}

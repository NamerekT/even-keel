import {
  CHARS_PER_TOKEN,
  type BigFileRow,
  type BigFilesLeak,
  type HookConfigRow,
  type InstructionRow,
  type LeakNorms,
  type LeaksHere,
  type LeaksInventory,
  type OnlyOn,
  type StartBreakdown,
} from '../stats/leaks.js'
import type { FileReads } from '../stats/leaks-reader.js'

/** The most big files the window lists; the figure counts them all. */
const BIG_FILE_ROWS = 50

export interface MachineAnswer {
  machine: string
  here: LeaksHere
}


export interface InventoryInput {
  at: string
  norms: LeakNorms
  /** The hub's own machine first. */
  answers: MachineAnswer[]
  missing: string[]
  /** `null` — Tally off: every big file counts, not only those read. */
  reads: FileReads[] | null
}

/** One project's answers of its machines, merged into the Leaks page's inventory (BTN-2031). */
export function mergeInventory({ at, norms, answers, missing, reads }: InventoryInput): LeaksInventory {
  const machines = answers.map((answer) => answer.machine)
  const only = (on: string[]): OnlyOn => (on.length === machines.length ? null : on)

  const instructions = grouped(
    answers.flatMap(({ machine, here }) => here.instructions.map((file) => ({ machine, key: `${file.kind}|${file.name}|${file.bytes}`, row: file }))),
  )
    .map(({ row, on }): InstructionRow => ({ ...row, machines: only(on) }))
    .sort((a, b) => b.bytes - a.bytes || a.name.localeCompare(b.name))
  const biggest = instructions[0]?.bytes ?? null

  const hooks = grouped(
    answers.flatMap(({ machine, here }) => here.hooks.map((hook) => ({ machine, key: JSON.stringify([hook.level, hook.event, hook.matcher, hook.command]), row: hook }))),
  ).map(({ row, on }): HookConfigRow => ({ ...row, machines: only(on) }))

  const start = answers
    .flatMap(({ machine, here }): StartBreakdown[] => (here.start === null ? [] : [{ ...here.start, machine }]))
    .sort((a, b) => b.at.localeCompare(a.at))[0] ?? null

  return {
    at,
    norms,
    machines,
    missing,
    instructions: { over: biggest !== null && biggest > norms.instructionBytes, bytes: biggest, rows: instructions },
    hooks,
    start,
    bigFiles: bigFilesOf(answers, reads),
    // The hub's own word, not the machines': `leaksInventory` fills it.
    servers: {},
  }
}

function grouped<T>(entries: { machine: string; key: string; row: T }[]): { row: T; on: string[] }[] {
  const groups = new Map<string, { row: T; on: string[] }>()
  for (const { machine, key, row } of entries) {
    const group = groups.get(key)
    if (group === undefined) groups.set(key, { row, on: [machine] })
    else if (!group.on.includes(machine)) group.on.push(machine)
  }
  return [...groups.values()]
}

function bigFilesOf(answers: MachineAnswer[], reads: FileReads[] | null): BigFilesLeak {
  const lines = new Map<string, number>()
  for (const { here } of answers) for (const file of here.bigFiles) lines.set(file.path, Math.max(lines.get(file.path) ?? 0, file.lines))
  let rows: BigFileRow[]
  if (reads === null) {
    rows = [...lines].map(([path, count]) => ({ path, lines: count, reads: null, tokens: null })).sort((a, b) => b.lines - a.lines || a.path.localeCompare(b.path))
  } else {
    const read = new Map(reads.map((each) => [each.path, each]))
    rows = [...lines]
      .flatMap(([path, count]) => {
        const found = read.get(path)
        return found === undefined || found.reads === 0 ? [] : [{ path, lines: count, reads: found.reads, tokens: Math.round(found.chars / CHARS_PER_TOKEN) }]
      })
      .sort((a, b) => b.tokens - a.tokens || b.reads - a.reads || a.path.localeCompare(b.path))
  }
  return { over: rows.length > 0, count: rows.length, rows: rows.slice(0, BIG_FILE_ROWS), tally: reads !== null }
}

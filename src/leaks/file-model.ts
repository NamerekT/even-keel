import { HOOK_LEVELS, INSTRUCTION_KINDS, type HookLevel, type InstructionKind } from '../stats/leaks.js'

// A file inside the window of a finding (BTN-2523): what the page asks for and what the machine that has it answers.
// No node imports: the page reads it.

/**
 * What the page may name: a place the finding told of, never a path of its own choice. `memory` — a file the index
 * `MEMORY.md` links to; `start` — an instruction file the newest sessions began with, by its path there.
 */
export type LeakFileAsk =
  | { kind: 'code'; path: string }
  | { kind: 'instructions'; level: InstructionKind; name: string }
  | { kind: 'memory'; name: string }
  | { kind: 'settings'; level: HookLevel }
  | { kind: 'start'; path: string }

/** One part of a file: a declaration, a section, a record of the memory's index. */
export interface FilePiece {
  name: string
  /** From 1. */
  line: number
  lines: number
  bytes: number
  /** A record of the index: the memory file it leads to. */
  file?: string
}

/** By what the parts of a file are measured. */
export type PieceMeasure = 'lines' | 'bytes'

/** How a text is shown: `index` — the memory's, a record a line; `settings` — JSON without what it hides. */
export type FileLook = 'code' | 'markdown' | 'index' | 'settings'

export interface LeakFileText {
  state: 'ok'
  look: FileLook
  /** From the repository's root or the folder's: what the page names the file by. */
  name: string
  bytes: number
  lines: number
  measure: PieceMeasure
  /** The biggest first; `null` — Even Keel cannot split this kind of file. */
  pieces: FilePiece[] | null
  text: string
  /** The line `text` begins at; the whole file begins at 1. */
  from: number
  whole: boolean
}

/** `gone` — no such file now; `outside` — a link that leads out of its folder; `large` — too big to read at all. */
export type LeakFile = LeakFileText | { state: 'gone' | 'outside' } | { state: 'binary' | 'large'; bytes: number }

export interface Grown {
  lines: number
  bytes: number
}

/** What a task added to a file in the time asked about, or a commit without a task. */
export interface GrownBy extends Grown {
  task: string | null
  /** The task's title in its tracker, else the subject of its last commit. */
  title: string
  /** The last commit, short. */
  commit: string
}

/** How a file grew over `GROWTH_DAYS`; `untracked` — it is not in the project's git, so nobody knows. */
export type LeakGrowth = { state: 'ok'; net: Grown; by: GrownBy[] } | { state: 'untracked' | 'gone' }

export const GROWTH_DAYS = 30

export interface LeakFileQuery {
  /** The project's id. */
  project: string
  /** The machine the finding names the file on; `null` — any that has the project. */
  machine: string | null
  ask: LeakFileAsk
}

/** The query of `/api/leaks/file` and `/api/leaks/growth` for a file. */
export function fileAskParams(ask: LeakFileAsk): Record<string, string> {
  return { ...ask }
}

/** Back from the query; `null` — it names no file a finding could. */
export function fileAskOf(params: URLSearchParams): LeakFileAsk | null {
  const kind = params.get('kind')
  const path = params.get('path') ?? ''
  const name = params.get('name') ?? ''
  const level = params.get('level') ?? ''
  if (kind === 'code' && path !== '') return { kind, path }
  if (kind === 'start' && path !== '') return { kind, path }
  if (kind === 'memory' && name !== '') return { kind, name }
  if (kind === 'settings' && (HOOK_LEVELS as readonly string[]).includes(level)) return { kind, level: level as HookLevel }
  if (kind === 'instructions' && name !== '' && (INSTRUCTION_KINDS as readonly string[]).includes(level)) return { kind, level: level as InstructionKind, name }
  return null
}

/** A path written under its folder: `/`-separated, with no way out and no drive. */
export function isPlainPath(path: string): boolean {
  return !/[\\\0]|^[A-Za-z]:/.test(path) && path.split('/').every((part) => part !== '' && part !== '.' && part !== '..')
}

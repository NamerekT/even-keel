import { readFile, realpath, stat } from 'node:fs/promises'
import { basename, join } from 'node:path'
import { sharedMemory } from '../account/share.js'
import { stripSettingsGuard } from '../account/settingsGuardStrip.js'
import { INSTRUCTION_FILES } from '../agent/projectRules.js'
import type { Git } from '../git/types.js'
import { isInside, relativeUnder } from '../paths.js'
import { isPlainPath, type FileLook, type FilePiece, type LeakFile, type LeakFileAsk, type LeakFileText } from './file-model.js'
import { isCodeFile } from './files.js'
import { codePieces, indexPieces, linesOf, markdownPieces } from './pieces.js'

// The files inside the windows of the Leaks page (BTN-2523), read on the machine that has them.

type Json = Record<string, unknown>

/** The most one answer carries; a longer file goes by the lines around the piece asked for. */
export const TEXT_CHARS = 262_144
/** Past this a file is not read: git's answer has a ceiling of its own (`runGit`). */
const READ_BYTES = 8 * 1024 * 1024
/** Lines shown before the one asked for. */
const BEFORE = 20
/** Git and editors look for a NUL there to call a file binary. */
const BINARY_CHARS = 8_000

const INDEX = 'MEMORY.md'
const PROJECT_SETTINGS = '.claude/settings.json'

export interface LookPlaces {
  repo: string
  branch: string
  git: Git
  globalDir: string
  /** Claude's config folders: a session names an instruction file by its own one. */
  homes: string[]
  plain: boolean
}

/** Where a file is: in the project's branch by its path from the root, or on the disk under a folder it may not leave. */
export type Place = { in: 'branch'; path: string } | { in: 'disk'; folder: string; name: string }

interface Named {
  place: Place
  look: FileLook
  name: string
}

/** A file of the project: the branch's, or the folder's own in a project without git. */
const ofProject = (places: LookPlaces, path: string): Place => (places.plain ? { in: 'disk', folder: places.repo, name: path } : { in: 'branch', path })

/**
 * Where an instruction file of a session's start is now, by its path in that session: a task's worktree may be gone, so
 * a file of the project is the branch's. `null` — none of the places Even Keel shows files from.
 */
export function startPlace(places: LookPlaces, path: string): Named | null {
  const inRepo = relativeUnder(path, places.repo)?.replace(/^\.claude\/worktrees\/[^/]+\//, '')
  if (inRepo !== undefined) {
    if (!/\.md$/i.test(inRepo) || /\.local\.md$/i.test(inRepo) || !isPlainPath(inRepo)) return null
    return { place: ofProject(places, inRepo), look: 'markdown', name: inRepo }
  }
  const memory = sharedMemory(places.globalDir, places.repo)
  if (basename(path) === INDEX && [memory, ...places.homes.map((home) => join(home, 'projects', basename(memory), 'memory'))].some((folder) => relativeUnder(path, folder) === INDEX))
    return { place: { in: 'disk', folder: memory, name: INDEX }, look: 'index', name: INDEX }
  for (const home of [places.globalDir, ...places.homes]) {
    if (relativeUnder(path, home) === 'CLAUDE.md') return { place: { in: 'disk', folder: places.globalDir, name: 'CLAUDE.md' }, look: 'markdown', name: 'CLAUDE.md' }
    const rule = relativeUnder(path, join(home, 'rules'))
    if (rule !== null && /\.md$/i.test(rule)) return { place: { in: 'disk', folder: join(home, 'rules'), name: rule }, look: 'markdown', name: `rules/${rule}` }
  }
  return null
}

/**
 * What the page asked for as a place, or `null`: a finding could not have named it. `started` — the instruction files
 * the newest sessions began with.
 */
export async function placeOf(places: LookPlaces, ask: LeakFileAsk, started: () => Promise<readonly string[]>): Promise<Named | null> {
  switch (ask.kind) {
    case 'code':
      return isPlainPath(ask.path) && isCodeFile(ask.path) ? { place: ofProject(places, ask.path), look: 'code', name: ask.path } : null
    case 'instructions': {
      if (ask.level === 'memory') return ask.name === INDEX ? { place: { in: 'disk', folder: sharedMemory(places.globalDir, places.repo), name: INDEX }, look: 'index', name: INDEX } : null
      if (ask.level === 'user') return ask.name === 'CLAUDE.md' ? { place: { in: 'disk', folder: places.globalDir, name: 'CLAUDE.md' }, look: 'markdown', name: ask.name } : null
      return (INSTRUCTION_FILES as readonly string[]).includes(ask.name) ? { place: ofProject(places, ask.name), look: 'markdown', name: ask.name } : null
    }
    case 'settings':
      return ask.level === 'project'
        ? { place: ofProject(places, PROJECT_SETTINGS), look: 'settings', name: PROJECT_SETTINGS }
        : { place: { in: 'disk', folder: places.globalDir, name: 'settings.json' }, look: 'settings', name: '~/.claude/settings.json' }
    case 'memory': {
      if (!isPlainPath(ask.name)) return null
      const folder = sharedMemory(places.globalDir, places.repo)
      const index = await readPlace(places, { in: 'disk', folder, name: INDEX })
      const linked = index.state === 'text' && indexPieces(index.text)?.some((piece) => piece.file === ask.name) === true
      return linked ? { place: { in: 'disk', folder, name: ask.name }, look: 'markdown', name: ask.name } : null
    }
    case 'start':
      return (await started()).includes(ask.path) ? startPlace(places, ask.path) : null
  }
}

export type Read = { state: 'text'; text: string; bytes: number } | Exclude<LeakFile, LeakFileText>

/** The text of a file at `ref` (the project's branch) or on the disk. */
export async function readPlace(places: Pick<LookPlaces, 'git' | 'repo' | 'branch'>, place: Place, ref: string = places.branch): Promise<Read> {
  return place.in === 'branch' ? readBranchFile(places.git, places.repo, ref, place.path) : readDiskFile(place.folder, place.name)
}

async function readBranchFile(git: Git, repo: string, ref: string, path: string): Promise<Read> {
  const listed = await git(repo, ['ls-tree', '-z', '-l', ref, '--', path])
  const found = listed.code === 0 ? listed.out.split('\0').map((line) => /^\s*(\d+) (\w+) (\w+)\s+(\d+|-)\t([^]*)$/.exec(line)).find((line) => line?.[5] === path) : undefined
  if (found == null || found[2] !== 'blob') return { state: 'gone' }
  if (found[1] === '120000') return { state: 'outside' }
  const bytes = Number(found[4])
  if (bytes > READ_BYTES) return { state: 'large', bytes }
  // `runGit` trims its answer: a mark before the text keeps the blank lines it begins with, or every number would shift.
  const shown = await git(repo, ['show', '-s', '--format=%x01', ref, found[3]!])
  if (shown.code !== 0) throw new Error(`git show ${path} failed (${shown.code}): ${shown.out}`)
  return textOf(shown.out.replace(/^\u0001\n?/, ''), bytes)
}

/** A link that leads out of the folder is refused: a session can write one. */
async function readDiskFile(folder: string, name: string): Promise<Read> {
  let file: string
  try {
    file = await realpath(join(folder, name))
  } catch {
    return { state: 'gone' }
  }
  if (!isInside(file, folder)) return { state: 'outside' }
  const { size, isFile } = await stat(file).then((found) => ({ size: found.size, isFile: found.isFile() }))
  if (!isFile) return { state: 'gone' }
  if (size > READ_BYTES) return { state: 'large', bytes: size }
  return textOf(await readFile(file, 'utf8'), size)
}

function textOf(text: string, bytes: number): Read {
  if (text.slice(0, BINARY_CHARS).includes('\0')) return { state: 'binary', bytes }
  return { state: 'text', text: text.replace(/^\ufeff/, ''), bytes }
}

const HIDDEN = '***'
/** Whole blocks of keys, and values named as one. */
const SECRET_BLOCKS = new Set(['env', 'headers'])
const SECRET_NAME = /token|secret|password|api[_-]?key$/i

/** The settings as the page shows them: without Even Keel's own guard and without what holds keys. `null` — no JSON. */
export function shownSettings(text: string): string | null {
  let settings: unknown
  try {
    settings = JSON.parse(text)
  } catch {
    return null
  }
  if (typeof settings !== 'object' || settings === null || Array.isArray(settings)) return null
  return `${JSON.stringify(stripSettingsGuard(settings as Json), (key, value: unknown) => (SECRET_BLOCKS.has(key) || (typeof value === 'string' && SECRET_NAME.test(key)) ? HIDDEN : value), 2)}\n`
}

const PIECES: Record<FileLook, (name: string, text: string) => FilePiece[] | null> = {
  code: codePieces,
  markdown: (_, text) => markdownPieces(text),
  index: (_, text) => indexPieces(text) ?? markdownPieces(text),
  settings: () => null,
}

/**
 * A file of a finding with what it is made of; `line` — the one the page wants to see, for a text too long to go whole.
 * `null` — no finding could name it. `fileLines` — the norm a big file is over.
 */
export async function readLeakFile(places: LookPlaces, ask: LeakFileAsk, line: number, fileLines: number, started: () => Promise<readonly string[]>): Promise<LeakFile | null> {
  const named = await placeOf(places, ask, started)
  if (named === null) return null
  const read = await readPlace(places, named.place)
  if (read.state !== 'text') return read
  const text = named.look === 'settings' ? shownSettings(read.text) : read.text
  if (text === null) return { state: 'gone' }
  const lines = linesOf(text)
  if (ask.kind === 'code' && lines.length <= fileLines) return { state: 'gone' }
  return {
    state: 'ok',
    look: named.look,
    name: named.name,
    bytes: read.bytes,
    lines: lines.length,
    measure: named.look === 'code' ? 'lines' : 'bytes',
    pieces: PIECES[named.look](named.name, text),
    ...around(lines, line),
  }
}

/** The whole text, or as many lines around `line` as one answer carries. */
export function around(lines: readonly string[], line: number, most = TEXT_CHARS): Pick<LeakFileText, 'text' | 'from' | 'whole'> {
  const whole = lines.join('\n')
  if (whole.length <= most) return { text: whole, from: 1, whole: true }
  const first = Math.max(0, Math.min(line - 1 - BEFORE, lines.length - 1))
  let end = first
  let length = 0
  while (end < lines.length && length + lines[end]!.length + 1 <= most) {
    length += lines[end]!.length + 1
    end += 1
  }
  const text = end === first ? lines[first]!.slice(0, most) : lines.slice(first, end).join('\n')
  return { text, from: first + 1, whole: false }
}

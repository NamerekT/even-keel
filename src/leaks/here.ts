import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { sharedMemory } from '../account/share.js'
import { stripSettingsGuard } from '../account/settingsGuardStrip.js'
import { INSTRUCTION_FILES, instructionsFor, type InstructionFile } from '../agent/projectRules.js'
import { CLAUDE } from '../claude/name.js'
import type { Git } from '../git/types.js'
import type { BigFileHere, HookHere, HookLevel, InstructionHere, LeaksHere, StartHere, StartItem } from '../stats/leaks.js'
import { readProjectSettings } from '../tools/projectSettings.js'
import { folderFiles, headLines, projectTranscripts } from '../tools/panel.js'
import { EXCEPTION_ATTRIBUTES, isCodeFile, parseExceptions, parseLineCounts, sectionsOf } from './files.js'
import { startPlace } from './look.js'
import { startOf } from './start.js'

type Json = Record<string, unknown>

/** How many of the last touched transcripts are compared by their start. */
const RECENT = 8
/** Paths per `git check-attr` call: the command line stays short on Windows. */
const ATTR_BATCH = 200

export interface HerePlaces {
  repo: string
  /** The project's branch: a task worktree starts from it, so its files are what sessions read. */
  branch: string
  git: Git
  /** The global Claude folder: the user's CLAUDE.md and settings.json, copied into every account folder. */
  globalDir: string
  /** Claude's config folders, whose transcripts are looked through. */
  homes: string[]
  /** A project without git: its folder's files instead of a branch. */
  plain: boolean
  fileLines: number
}

/** What this machine tells of the project for the Leaks page (BTN-2031, `leaks.here`). */
export async function readLeaksHere(places: HerePlaces): Promise<LeaksHere> {
  const [instructions, hooks, start, bigFiles] = await Promise.all([readInstructions(places), readHooks(places), readStart(places), readBigFiles(places)])
  return { instructions, hooks, start, bigFiles }
}

const utf8 = (text: string): number => Buffer.byteLength(text, 'utf8')

function instruction(kind: InstructionHere['kind'], name: string, text: string | undefined): InstructionHere[] {
  return text === undefined ? [] : [{ kind, name, bytes: utf8(text), sections: sectionsOf(text, utf8) }]
}

const readText = (path: string): Promise<string | undefined> => readFile(path, 'utf8').then((text) => text, () => undefined)

async function readInstructions(places: HerePlaces): Promise<InstructionHere[]> {
  const [user, memory, project] = await Promise.all([
    readText(join(places.globalDir, 'CLAUDE.md')),
    readText(join(sharedMemory(places.globalDir, places.repo), 'MEMORY.md')),
    readProjectInstructions(places),
  ])
  return [...instruction('user', 'CLAUDE.md', user), ...project.flatMap(([name, text]) => instruction('project', name, text)), ...instruction('memory', 'MEMORY.md', memory)]
}

async function readProjectInstructions({ git, repo, branch, plain }: HerePlaces): Promise<[InstructionFile, string][]> {
  if (plain) {
    const texts = await Promise.all(INSTRUCTION_FILES.map(async (name) => [name, await readText(join(repo, name))] as const))
    const present = texts.filter((each): each is readonly [InstructionFile, string] => each[1] !== undefined)
    const read = instructionsFor(CLAUDE, present.map(([name]) => name))
    return present.filter(([name]) => read.includes(name)).map(([name, text]) => [name, text])
  }
  const listed = await git(repo, ['ls-tree', '--name-only', branch, '--', ...INSTRUCTION_FILES])
  if (listed.code !== 0) return []
  const present = INSTRUCTION_FILES.filter((name) => listed.out.split('\n').some((line) => line.trim() === name))
  const shown = await Promise.all(instructionsFor(CLAUDE, present).map(async (name) => [name, await git(repo, ['show', `${branch}:${name}`])] as const))
  return shown.flatMap(([name, result]) => (result.code === 0 ? [[name, result.out] as [InstructionFile, string]] : []))
}

async function readHooks(places: HerePlaces): Promise<HookHere[]> {
  const user = parseObject(await readText(join(places.globalDir, 'settings.json')))
  const { project } = await readProjectSettings(places.git, places.repo, places.branch, places.plain)
  return [...hooksOf(user === undefined ? undefined : stripSettingsGuard(user), 'user'), ...hooksOf(project, 'project')]
}

/** The commands of a `settings.json`'s `hooks`, one row each. */
export function hooksOf(settings: Json | undefined, level: HookLevel): HookHere[] {
  const hooks = objectOf(settings?.hooks)
  return Object.entries(hooks).flatMap(([event, groups]) =>
    (Array.isArray(groups) ? groups : []).flatMap((group: unknown) => {
      const entry = objectOf(group)
      const matcher = typeof entry.matcher === 'string' && entry.matcher !== '' && entry.matcher !== '*' ? entry.matcher : null
      return (Array.isArray(entry.hooks) ? entry.hooks : []).flatMap((hook: unknown) => {
        const { command, args } = objectOf(hook)
        const text = typeof command === 'string' ? [command, ...(Array.isArray(args) ? args.filter((arg) => typeof arg === 'string') : [])].join(' ') : null
        return text === null ? [] : [{ level, event, matcher, command: text }]
      })
    }),
  )
}

/** The starts of the last touched sessions, the newest first. */
async function readStarts(homes: string[], repo: string): Promise<StartHere[]> {
  const recent = projectTranscripts(homes, repo)
    .sort((a, b) => b.at - a.at)
    .slice(0, RECENT)
  const starts = (await Promise.all(recent.map(async ({ file }) => startOf(await headLines(file).catch(() => []))))).filter((each) => each !== null)
  return starts.sort((a, b) => b.at.localeCompare(a.at))
}

async function readStart(places: HerePlaces): Promise<StartHere | null> {
  const newest = (await readStarts(places.homes, places.repo))[0]
  if (newest === undefined) return null
  const opening = (item: StartItem): StartItem => (startPlace(places, item.name) === null ? item : { ...item, opens: true })
  return { ...newest, parts: newest.parts.map((part) => (part.kind === 'instructions' ? { ...part, items: part.items.map(opening) } : part)) }
}

/** The instruction files the last sessions began with, by their paths there: what the window of the start may open. */
export async function startedFiles({ homes, repo }: Pick<HerePlaces, 'homes' | 'repo'>): Promise<string[]> {
  const starts = await readStarts(homes, repo)
  return [...new Set(starts.flatMap((start) => start.parts.flatMap((part) => (part.kind === 'instructions' ? part.items.map((item) => item.name) : []))))]
}

async function readBigFiles({ git, repo, branch, plain, fileLines }: HerePlaces): Promise<BigFileHere[]> {
  if (plain) return readFolderBigFiles(repo, fileLines)
  const counted = await git(repo, ['grep', '-I', '-z', '-c', '', branch])
  if (counted.code !== 0) return []
  const found = parseLineCounts(counted.out, branch, fileLines)
  const excepted = new Set<string>()
  for (let at = 0; at < found.length; at += ATTR_BATCH) {
    const paths = found.slice(at, at + ATTR_BATCH).map((file) => file.path)
    const marked = await git(repo, ['check-attr', '-z', `--source=${branch}`, ...EXCEPTION_ATTRIBUTES, '--', ...paths])
    if (marked.code === 0) for (const path of parseExceptions(marked.out)) excepted.add(path)
  }
  return found.filter((file) => !excepted.has(file.path))
}

async function readFolderBigFiles(root: string, norm: number): Promise<BigFileHere[]> {
  const files = folderFiles(root).filter(isCodeFile)
  const counted = await Promise.all(
    files.map(async (path) => {
      const text = await readText(join(root, path))
      return { path, lines: text === undefined ? 0 : text.split('\n').length - (text.endsWith('\n') ? 1 : 0) }
    }),
  )
  return counted.filter((file) => file.lines > norm).sort((a, b) => b.lines - a.lines || a.path.localeCompare(b.path))
}

function parseObject(text: string | undefined): Json | undefined {
  if (text === undefined) return undefined
  try {
    const value: unknown = JSON.parse(text)
    return typeof value === 'object' && value !== null && !Array.isArray(value) ? (value as Json) : undefined
  } catch {
    return undefined
  }
}

const objectOf = (value: unknown): Json => (typeof value === 'object' && value !== null && !Array.isArray(value) ? (value as Json) : {})

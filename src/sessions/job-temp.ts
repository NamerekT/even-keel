/**
 * The temporary folders of Claude `--bg` sessions, `<account folder>/jobs/<job>/tmp` (BTN-2487): the CLI removes one only
 * with its job, which Even Keel never deletes. Only the folder's content goes; the job's state and timeline stay.
 */
import { lstat, readdir, readFile, realpath, stat } from 'node:fs/promises'
import { basename, join } from 'node:path'
import { emptyFolder, type CleanIo } from '../git/slot-clean.js'
import { isInside } from '../paths.js'
import { isLive, type AgentEntry } from './agents.js'

/** An account folder, by the key the sessions' listing names it. */
export interface TempHome {
  key: string
  dir: string
}

/** A job whose temporary folder holds something, with the sessions its `state.json` names; none — no readable state. */
export interface TempFolder {
  home: string
  job: string
  sessionIds: string[]
}

export interface TempTarget {
  home: string
  job: string
  /** Cleaned only if the session has had no message since this time, ms; absent — whenever it is at rest. */
  idleBefore?: number
}

export interface CleanedTemp {
  folders: number
  files: number
  bytes: number
  left: string[]
}

export interface CleanOptions {
  agents: readonly AgentEntry[]
  /** Where the machine's processes work and what they were started with (`processPlaces`). */
  places: () => Promise<string[]>
  io?: CleanIo
}

interface JobState {
  sessionId?: unknown
  resumeSessionId?: unknown
  /** The session's transcript. */
  linkScanPath?: unknown
}

const jobDir = (home: TempHome, job: string): string => join(home.dir, 'jobs', job)

export async function listTempFolders(homes: readonly TempHome[]): Promise<TempFolder[]> {
  const folders: TempFolder[] = []
  for (const home of homes) {
    for (const job of await readdir(join(home.dir, 'jobs')).catch(() => [])) {
      if (!(await holdsAny(join(jobDir(home, job), 'tmp')))) continue
      folders.push({ home: home.key, job, sessionIds: sessionsOf(await stateOf(home, job)) })
    }
  }
  return folders
}

/**
 * Empties the targets' temporary folders, leaving those of a session that is live, waits for an answer or is starting,
 * and those a process still works from. Nothing is stopped or written to.
 */
export async function cleanTempFolders(homes: readonly TempHome[], targets: readonly TempTarget[], options: CleanOptions): Promise<CleanedTemp> {
  const cleaned: CleanedTemp = { folders: 0, files: 0, bytes: 0, left: [] }
  let places: string[] | undefined
  for (const target of targets) {
    const home = homes.find((each) => each.key === target.home)
    if (home === undefined || target.job !== basename(target.job) || target.job === '..') continue
    const tmp = join(jobDir(home, target.job), 'tmp')
    if (!(await holdsAny(tmp))) continue
    const state = await stateOf(home, target.job)
    if (options.agents.some((agent) => ofJob(agent, target, sessionsOf(state)) && holdsOn(agent))) continue
    if (target.idleBefore !== undefined && (await lastMessageAt(home, target.job, state)) >= target.idleBefore) continue
    places ??= await options.places()
    if (await inUse(tmp, places)) continue
    const emptied = await emptyFolder(tmp, options.io)
    cleaned.folders += 1
    cleaned.files += emptied.files
    cleaned.bytes += emptied.bytes
    cleaned.left.push(...emptied.left)
  }
  return cleaned
}

/** A folder that is a link is someone else's: it is not entered. */
async function holdsAny(folder: string): Promise<boolean> {
  const found = await lstat(folder).catch(() => null)
  if (found === null || !found.isDirectory()) return false
  return (await readdir(folder).catch(() => [])).length > 0
}

async function stateOf(home: TempHome, job: string): Promise<JobState> {
  try {
    return (JSON.parse(await readFile(join(jobDir(home, job), 'state.json'), 'utf8')) ?? {}) as JobState
  } catch {
    return {}
  }
}

function sessionsOf({ sessionId, resumeSessionId }: JobState): string[] {
  return [...new Set([sessionId, resumeSessionId].filter((id): id is string => typeof id === 'string' && id !== ''))]
}

/** Also a session resumed as a copy under another job or in another account folder. */
function ofJob(agent: AgentEntry, { home, job }: TempTarget, sessions: string[]): boolean {
  return (agent.id === job && (agent.account ?? 'global') === home) || sessions.includes(agent.sessionId) || agent.sessionId.startsWith(job)
}

/** `working` without a process is a session still starting, unless the listing found it dead. */
function holdsOn(agent: AgentEntry): boolean {
  return isLive(agent) || agent.status === 'waiting' || agent.state === 'blocked' || (agent.state === 'working' && agent.abandoned !== true)
}

/** By the transcript; a job without one by its timeline, its state, then its folder. */
async function lastMessageAt(home: TempHome, job: string, { linkScanPath }: JobState): Promise<number> {
  const folder = jobDir(home, job)
  const paths = [...(typeof linkScanPath === 'string' ? [linkScanPath] : []), join(folder, 'timeline.jsonl'), join(folder, 'state.json'), folder]
  for (const path of paths) {
    const found = await stat(path).catch(() => null)
    if (found !== null) return found.mtimeMs
  }
  return Date.now()
}

const comparable = (text: string): string =>
  process.platform === 'win32' ? text.replaceAll('\\', '/').toLowerCase() : process.platform === 'darwin' ? text.toLowerCase() : text

async function inUse(tmp: string, places: string[]): Promise<boolean> {
  const names = [tmp, await realpath(tmp).catch(() => tmp)].map(comparable)
  return places.some((place) => isInside(place, tmp) || names.some((name) => comparable(place).includes(name)))
}

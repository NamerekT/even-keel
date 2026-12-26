import { GROWTH_DAYS, type Grown, type GrownBy, type LeakFileAsk, type LeakGrowth, type PieceMeasure } from './file-model.js'
import { placeOf, readPlace, type LookPlaces } from './look.js'
import { linesOf } from './pieces.js'

/** The tasks a window names: a digest, not a page of a list. */
const TOP = 3
const DAY_MS = 24 * 60 * 60_000

const utf8 = (text: string): number => Buffer.byteLength(text, 'utf8')

/**
 * How a file of a finding grew over the last `GROWTH_DAYS` on the project's branch and which tasks added most, by the key
 * in the commit's message; `prefixes` — the project's task prefixes (`UTF-8` is no task). `null` — no finding could name
 * the file. A file moved meanwhile is followed; one split off another began in that commit.
 */
export async function readLeakGrowth(places: LookPlaces, ask: LeakFileAsk, prefixes: readonly string[], started: () => Promise<readonly string[]>, now: Date = new Date()): Promise<LeakGrowth | null> {
  const named = await placeOf(places, ask, started)
  if (named === null) return null
  if (named.place.in === 'disk') return { state: 'untracked' }
  const { git, repo, branch } = places
  const { path } = named.place
  const size = async (at: string, ref: string): Promise<Grown | null> => {
    const read = await readPlace(places, { in: 'branch', path: at }, ref)
    return read.state === 'text' ? { lines: linesOf(read.text).length, bytes: read.bytes } : null
  }
  const today = await size(path, branch)
  if (today === null) return { state: 'gone' }

  const since = new Date(now.getTime() - GROWTH_DAYS * DAY_MS).toISOString()
  const before = await git(repo, ['rev-list', '-1', '--first-parent', `--before=${since}`, branch])
  const base = before.code === 0 && /^[0-9a-f]+$/.test(before.out) ? before.out : null
  const log = await git(
    repo,
    ['-c', 'core.quotePath=false', 'log', '--follow', '-p', '-U0', '--no-color', '--no-ext-diff', '--no-textconv', '--no-show-signature', '--format=%x01%h%x00%B%x00', base === null ? branch : `${base}..${branch}`, '--', path],
    { GIT_LITERAL_PATHSPECS: '1' },
  )
  if (log.code !== 0) throw new Error(`git log ${path} failed (${log.code}): ${log.out.slice(0, 500)}`)

  const { commits, born, first } = parseGrowth(log.out, path)
  const then = base === null || born ? null : await size(first, base)
  const net: Grown = { lines: today.lines - (then?.lines ?? 0), bytes: today.bytes - (then?.bytes ?? 0) }
  if (born) {
    // Git shows a file split off another as the difference from it: what the later commits did not add came then.
    const start = commits.at(-1)!
    const later = commits.slice(0, -1)
    start.lines = net.lines - later.reduce((sum, each) => sum + each.lines, 0)
    start.bytes = net.bytes - later.reduce((sum, each) => sum + each.bytes, 0)
  }
  return { state: 'ok', net, by: grownBy(commits, prefixes, named.look === 'code' ? 'lines' : 'bytes') }
}

export interface GrownCommit extends Grown {
  commit: string
  message: string
}

/**
 * `git log --follow -p -U0` with `%x01%h%x00%B%x00` before each patch, the newest first. `first` — the file's name before
 * the oldest commit; `born` — that commit made it out of another file that stayed.
 */
export function parseGrowth(out: string, path: string): { commits: GrownCommit[]; born: boolean; first: string } {
  const commits: GrownCommit[] = []
  let first = path
  for (const entry of out.split('\u0001').slice(1)) {
    const [commit = '', message = '', patch = ''] = entry.split('\0')
    const grown: GrownCommit = { commit, message: message.trim(), lines: 0, bytes: 0 }
    commits.push(grown)
    let inside = false
    for (const line of patch.split('\n')) {
      if (line.startsWith('@@')) inside = true
      else if (!inside) {
        const renamed = /^rename from (.+)$/.exec(line)
        if (renamed !== null) first = renamed[1]!
        if (line.startsWith('copy from ')) return { commits, born: true, first }
      } else if (line.startsWith('+') || line.startsWith('-')) {
        const sign = line.startsWith('+') ? 1 : -1
        grown.lines += sign
        grown.bytes += sign * utf8(line)
      }
    }
  }
  return { commits, born: false, first }
}

/** The tasks that added most, the commits of one together; a commit without a task by itself. */
export function grownBy(commits: readonly GrownCommit[], prefixes: readonly string[], measure: PieceMeasure): GrownBy[] {
  const found = new Map<string, GrownBy>()
  for (const { commit, message, lines, bytes } of commits) {
    const subject = message.split('\n', 1)[0]!
    const task = taskIn(message, prefixes)
    const key = task ?? commit
    const known = found.get(key)
    if (known === undefined) found.set(key, { task, title: titleOf(subject, task), commit, lines, bytes })
    else {
      known.lines += lines
      known.bytes += bytes
    }
  }
  return [...found.values()]
    .filter((each) => each[measure] > 0)
    .sort((a, b) => b[measure] - a[measure])
    .slice(0, TOP)
}

function taskIn(message: string, prefixes: readonly string[]): string | null {
  if (prefixes.length === 0) return null
  return new RegExp(`(?<![\\w-])(?:${prefixes.map((prefix) => prefix.replace(/[^\w]/g, '\\$&')).join('|')})-\\d+(?![\\w-])`).exec(message)?.[0] ?? null
}

/** The commit's subject without the task's key it begins or ends with. */
function titleOf(subject: string, task: string | null): string {
  if (task === null) return subject
  const rest = subject
    .replace(`[${task}]`, '')
    .replace(`(${task})`, '')
    .replace(new RegExp(`^\\s*${task}\\b`), '')
    .replace(/^[\s:—–-]+/, '')
    .trim()
  return rest === '' ? subject : rest
}

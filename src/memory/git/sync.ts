import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { runGit } from '../../git/run.js'
import { pushRefusal, REJECTED } from '../../git/sync.js'
import type { Git, GitResult } from '../../git/types.js'
import { fileHash, MEMORY_INDEX, MIRROR_MARK, parseMemoryFile, type MemoryFact } from '../record.js'
import { conflictTrailer, openConflicts, pendingConflicts, SAVED_FILE, saveConflicts, savedMarks } from './conflicts.js'
import { flavorOf, MEMORY_FLAVOR, type SyncFlavor, type SyncKind } from './flavor.js'
import type { Meeting } from './config-files.js'
import { settleTexts, type Settled, type Sides } from './merge.js'
import { indexPast, type PastCommits } from './index-past.js'
import { reindex } from './reindex.js'
import { findSecrets } from './secrets.js'
import { watchWhileThere } from './watch.js'

/** A change is committed this long after the last edit in the folder. */
export const SETTLE_MS = 30_000
/** After a sync that could not reach the remote, the next try comes this much later, unless an edit or a call comes first. */
export const RETRY_MS = 5 * 60_000
/** The memory repository's own branch: it is Even Keel's repository, never a project's, so no `branch` key applies. */
export const MEMORY_BRANCH = 'main'
export const ATTRIBUTES = MEMORY_FLAVOR.attributes

const PUSH_ROUNDS = 3
const REBASE_STEPS = 200
const SCAN_LIMIT = 1024 * 1024
/** Where a sync puts the texts it merges, inside `.git` so that the folder's watcher never sees them. */
const SCRATCH = '.git/even-keel-merge'

/** What a rebase met of a file changed on both sides: the remote's version and their common one. */
type Met = Omit<Sides, 'own' | 'ownCommitted'>

export interface MemorySyncDeps {
  /** The working copy: a project's memory folder (`sharedMemory`), or the global configuration's (`configStore`). */
  folder: string
  /** The project's bare repository: a path or any address git takes. */
  remote: string
  /** Who the commits are by: the machine's name. */
  author: string
  log(line: string): void
  /** `memory` when absent (BTN-1690, `SyncFlavor`). */
  kind?: SyncKind
  git?: Git
  schedule?(run: () => void, ms: number): () => void
  /** Calls `changed` on every edit in the folder, its subfolders too where `nested`; gives the way to stop. */
  watch?(folder: string, changed: () => void, nested: boolean): () => void
  /** Called after a push brought the remote new commits; never waited for (the hub's mirror, BTN-1649). */
  pushed?(): void
  /** Runs inside each sync before its commit of local edits: files laid into the folder from elsewhere (`ConfigFiles`). */
  beforeCommit?(): void
  /**
   * After that commit: files from elsewhere that meet the folder's own with no common version (`ConfigFiles.meetings`,
   * BTN-1745), each settled as two copies' first meeting is.
   */
  meetings?(): Meeting[]
  /** Files the folder keeps apart from its source now (BTN-1745): their open conflicts met here end. */
  apart?(): readonly string[]
  /** Runs inside each sync once it is done with the remote, reached or not. */
  afterSync?(): void
  /** After each sync and each `settle`, once `CONFLICTS_FILE` is written: the page's view of them (BTN-1692). */
  conflictsSaved?(): void
}

export interface SyncOutcome {
  /** The folder's files that went into the commit of local edits. */
  committed: string[]
  /** Files kept out of it for what looks like a key (`findSecrets`). */
  withheld: string[]
  /** Records changed on the same lines on both sides: the newer version kept, sessions asked to merge the other. */
  conflicts: string[]
  /** The remote was reached: fetched, rebased onto and pushed what was ahead. */
  reached: boolean
}

/**
 * A project's memory folder kept in step with its bare repository (BTN-1645), on the hub and on a machine alike.
 * A sync commits the folder's edits, fetches, rebases onto the remote (`MEMORY.md` merges by union and is tidied after
 * by `reindex`; a record changed on both sides by `settleTexts`) and pushes. A folder that is missing, empty or not
 * a repository becomes one and takes the remote's history, so an empty folder never deletes a record: only a commit
 * of a deletion does. An empty folder with an empty remote commits nothing. Without the remote the commits stay local
 * until a sync reaches it. One sync runs at a time. After each the conflicts the history leaves open go into
 * `CONFLICTS_FILE` for the hook and the memory tools (BTN-1686). The global configuration is synced the same way, with
 * the differences of its `SyncFlavor` (BTN-1690).
 */
export class MemorySync {
  private readonly git: Git
  private readonly flavor: SyncFlavor
  /** The prefix of its log lines and commit titles. */
  private readonly label: string
  private current: Promise<unknown> = Promise.resolve()
  private pending: Promise<SyncOutcome> | null = null
  private cancel: (() => void) | null = null
  private retrying = false
  private unwatch: (() => void) | null = null
  private stopped = false
  /** Withheld file contents already logged, so a file left with a key is not logged at every sync. */
  private readonly told = new Set<string>()
  /** `origin` is known to be `remote`: checked once, again after a new `.git` or a failed fetch. */
  private origin = false
  /** `.git` was made by this sync and has no remote ref yet: the counts of `exchange` would fail, `show-ref` goes first. */
  private fresh = false
  /**
   * The copy has had the remote's branch: it has exchanged with the network. `false` while it joins (EKR-166): a file
   * met with no common version keeps the network's, where `firstMeetingConflicts`. `null` — not checked yet.
   */
  private joined: boolean | null = null

  constructor(private readonly deps: MemorySyncDeps) {
    this.git = deps.git ?? runGit
    this.flavor = flavorOf(deps.kind ?? 'memory')
    this.label = this.flavor.kind
  }

  /** The first sync — it commits what was edited while Even Keel was not running — then a sync after every edit. */
  start(): Promise<SyncOutcome> {
    this.stopped = false
    return this.sync()
  }

  stop(): void {
    this.stopped = true
    this.cancel?.()
    this.cancel = null
    this.unwatch?.()
    this.unwatch = null
  }

  /** An edit in the folder: a sync `SETTLE_MS` after the last one. */
  touched(): void {
    if (!this.stopped) this.arm(SETTLE_MS, false)
  }

  /** A sync now, or after the running one; calls meanwhile share the one queued. */
  sync(): Promise<SyncOutcome> {
    if (this.pending !== null) return this.pending
    const next = this.current
      .catch(() => {})
      .then(() => {
        this.pending = null
        return this.syncNow()
      })
    this.pending = next
    this.current = next
    return next
  }

  /** A change of the folder's files by Even Keel itself (the memory tools), run between two syncs, never inside one. */
  edit<T>(step: () => T): Promise<T> {
    const next = this.current.catch(() => {}).then(step)
    this.current = next
    return next
  }

  /**
   * A person's choice of a version for a conflict they settle (`SyncFlavor.human`, BTN-1692): `kept` leaves the file as
   * it is, `other` writes the other version into it; either is one commit with the `settled` trailer, then a sync, so
   * the conflict ends on every copy. `false` — no such conflict open with the file as `hash` says: settled already, or
   * the file saved since.
   */
  async settle(file: string, hash: string, take: 'kept' | 'other'): Promise<boolean> {
    const { folder, author } = this.deps
    const done = await this.edit(async () => {
      const conflict = pendingConflicts(folder).find((each) => each.human === true && each.file === file && each.hash === hash)
      if (conflict === undefined) return false
      if (take === 'other') writeFileSync(join(folder, file), conflict.otherText)
      await this.must('add', '--', file)
      const title = `${this.label}: ${file} settled by a person on ${author}, ${take === 'kept' ? 'its version kept' : 'the other version taken'}`
      await this.must('commit', '-q', '--no-verify', '--allow-empty', '-m', title, '-m', `${this.flavor.settled}: ${file}`)
      saveConflicts(folder, pendingConflicts(folder).filter((each) => each.file !== file))
      this.deps.conflictsSaved?.()
      return true
    })
    if (done) {
      this.deps.log(`${this.label}: ${folder} ${file} settled by a person: ${take === 'kept' ? 'the newer version kept' : 'the other version taken'}`)
      await this.sync()
    }
    return done
  }

  private arm(ms: number, retry: boolean): void {
    if (retry && this.cancel !== null) return
    this.cancel?.()
    this.retrying = retry
    const schedule = this.deps.schedule ?? defaultSchedule
    this.cancel = schedule(() => {
      this.cancel = null
      void this.sync()
    }, ms)
  }

  private async syncNow(): Promise<SyncOutcome> {
    const outcome: SyncOutcome = { committed: [], withheld: [], conflicts: [], reached: false }
    if (this.retrying) {
      this.cancel?.()
      this.cancel = null
    }
    try {
      await this.ensureRepository()
      this.deps.beforeCommit?.()
      await this.commitEdits(outcome)
      await this.commitSaved()
      await this.commitApart()
      await this.exchangeAll(outcome)
      // Against the remote's version as it is now, so the meeting is not met again by the rebase.
      if (outcome.reached && (await this.commitMeetings(outcome))) {
        outcome.reached = false
        await this.exchangeAll(outcome)
      }
      this.deps.afterSync?.()
      saveConflicts(this.deps.folder, await openConflicts((...args) => this.run(...args), this.deps.folder, this.flavor))
    } catch (error) {
      this.deps.log(`${this.label}: ${this.deps.folder} sync failed: ${(error as Error).message}`)
    }
    this.deps.conflictsSaved?.()
    if (!this.stopped) {
      this.watchFolder()
      if (!outcome.reached) this.arm(RETRY_MS, true)
    }
    return outcome
  }

  private async exchangeAll(outcome: SyncOutcome): Promise<void> {
    for (let round = 0; round < PUSH_ROUNDS && !outcome.reached; round++) {
      const step = await this.exchange(outcome)
      if (step === 'failed') break
      outcome.reached = step === 'pushed'
    }
  }

  private run(...args: string[]): Promise<GitResult> {
    const { folder, author } = this.deps
    const config: [string, string][] = [
      ['user.name', author],
      ['user.email', `${author.toLowerCase().replace(/[^a-z0-9.-]+/g, '-') || 'machine'}@even-keel.invalid`],
      ['core.hooksPath', join(folder, '.git', 'no-hooks')],
      ['commit.gpgSign', 'false'],
      ['advice.detachedHead', 'false'],
      // Git for Windows sets `core.autocrlf` system-wide: the files must stay byte for byte what every copy wrote.
      ['core.autocrlf', 'false'],
    ]
    // A machine's remote is its relay on the loopback (BTN-1648): a proxy of the environment must not catch it.
    const env: Record<string, string> = { GIT_CONFIG_COUNT: String(config.length), GIT_EDITOR: 'true', NO_PROXY: '127.0.0.1', no_proxy: '127.0.0.1' }
    config.forEach(([key, value], index) => {
      env[`GIT_CONFIG_KEY_${index}`] = key
      env[`GIT_CONFIG_VALUE_${index}`] = value
    })
    return this.git(folder, args, env)
  }

  private async must(...args: string[]): Promise<string> {
    const result = await this.run(...args)
    if (result.code !== 0) throw new Error(`git ${args[0]}: ${result.out}`)
    return result.out
  }

  private async ensureRepository(): Promise<void> {
    const { folder, remote } = this.deps
    mkdirSync(folder, { recursive: true })
    if (!existsSync(join(folder, '.git'))) {
      await this.must('init', '-q', '-b', MEMORY_BRANCH)
      this.deps.log(`${this.label}: ${folder} is a new working copy of ${remote}`)
      // A new `.git` has no remote to read first.
      await this.must('remote', 'add', 'origin', remote)
      this.origin = true
      this.fresh = true
      this.joined = false
    }
    if (!this.origin) {
      const url = await this.run('remote', 'get-url', 'origin')
      if (url.code !== 0) await this.must('remote', 'add', 'origin', remote)
      else if (url.out !== remote) await this.must('remote', 'set-url', 'origin', remote)
      this.origin = true
    }
    if (this.rebasing()) {
      await this.run('rebase', '--abort')
      this.deps.log(`${this.label}: ${folder} a rebase was left unfinished: aborted, the local commits are kept`)
    }
    const info = join(folder, '.git', 'info')
    mkdirSync(info, { recursive: true })
    writeIfOther(join(info, 'attributes'), this.flavor.attributes)
    writeIfOther(join(info, 'exclude'), `${MIRROR_MARK}\n`)
  }

  private rebasing(): boolean {
    const dir = join(this.deps.folder, '.git')
    return existsSync(join(dir, 'rebase-merge')) || existsSync(join(dir, 'rebase-apply'))
  }

  private async hasHead(): Promise<boolean> {
    return (await this.run('rev-parse', '--verify', '-q', 'HEAD')).code === 0
  }

  /** Every edit of the folder into one commit, a file that looks like it holds a key left out (and logged once). */
  private async commitEdits(outcome: SyncOutcome): Promise<void> {
    const { folder } = this.deps
    if (readdirSync(folder).every((name) => name === '.git')) return
    await this.must('add', '-A')
    const staged = statusList(await this.must('diff', '--cached', '--name-status', '-z'))
    let head: boolean | undefined
    for (const { status, path } of staged) {
      if (!'ACMR'.includes(status)) continue
      const text = readText(join(folder, path))
      const hits = text === null ? [] : findSecrets(text)
      if (hits.length === 0) continue
      head ??= await this.hasHead()
      const known = head && (await this.run('cat-file', '-e', `HEAD:${path}`)).code === 0
      await this.must(...(known ? ['reset', '-q', 'HEAD', '--', path] : ['rm', '--cached', '-q', '--', path]))
      outcome.withheld.push(path)
      const told = `${path}\0${fileHash(text!)}`
      if (!this.told.has(told)) {
        this.told.add(told)
        const where = hits.map((hit) => `${hit.kind} on line ${hit.line}`).join(', ')
        this.deps.log(`${this.label}: ${folder} ${path} is not committed: it looks like it holds a key (${where}); remove it from the file`)
      }
    }
    outcome.committed = outcome.withheld.length === 0 ? staged.map((each) => each.path) : list(await this.must('diff', '--cached', '--name-only', '-z'))
    if (outcome.committed.length === 0) return
    const files = outcome.committed.length === 1 ? '1 file' : `${outcome.committed.length} files`
    await this.must('commit', '-q', '--no-verify', '-m', `${this.label}: ${files} from ${this.deps.author}`, '-m', outcome.committed.join('\n'))
  }

  /**
   * The conflicts sessions saved with their text unchanged (`SAVED_FILE`, BTN-1746) end by one commit with the `settled`
   * trailer, which the push carries to every copy. A mark the conflict has moved past is dropped with the rest; a mark
   * written while this ran stays for the next sync.
   */
  private async commitSaved(): Promise<void> {
    const { folder, author } = this.deps
    const path = join(folder, SAVED_FILE)
    if (!existsSync(path)) return
    const read = readFileSync(path, 'utf8')
    const marks = savedMarks(folder)
    const open = await openConflicts((...args) => this.run(...args), folder, this.flavor)
    const ended = open.filter((conflict) => conflict.human !== true && marks.some((mark) => mark.file === conflict.file && mark.hash === conflict.hash)).map((conflict) => conflict.file)
    if (ended.length > 0) {
      const title = `${this.label}: ${ended.join(', ')} saved unchanged by a session on ${author}, the conflict ends`
      await this.must('commit', '-q', '--no-verify', '--allow-empty', '-m', title, '-m', ended.map((file) => `${this.flavor.settled}: ${file}`).join('\n'))
      this.deps.log(`${this.label}: ${folder} ${ended.join(', ')} saved unchanged by a session: the newer version is kept, the conflict ends`)
    }
    if (readFileSync(path, 'utf8') === read) rmSync(path, { force: true })
  }

  /**
   * The files of `meetings` settle as a first meeting (BTN-1745): the newer version stays in the file under the conflict
   * trailer and the other is its parent's, so a person or a session chooses, and nothing is replaced silently. Newer is
   * the own file's time against its last commit's here. One that looks like it holds a key waits, as an edit would.
   * `true` — a meeting was committed.
   */
  private async commitMeetings(outcome: SyncOutcome): Promise<boolean> {
    const { folder, author } = this.deps
    let met = false
    for (const meeting of this.deps.meetings?.() ?? []) {
      const { file, text } = meeting
      const path = join(folder, file)
      const copy = readText(path)
      if (copy === null) continue
      const hits = findSecrets(text)
      if (hits.length > 0) {
        outcome.withheld.push(file)
        const told = `${file}\0${fileHash(text)}`
        if (!this.told.has(told)) {
          this.told.add(told)
          this.deps.log(`${this.label}: ${folder} ${file} of this machine is not committed: it looks like it holds a key (${hits.map((hit) => `${hit.kind} on line ${hit.line}`).join(', ')}); remove it from the file`)
        }
        continue
      }
      const ownNewer = meeting.time.getTime() >= (await this.authored('HEAD', file))
      if (!ownNewer) {
        writeFileSync(path, text)
        await this.must('add', '--', file)
        await this.must('commit', '-q', '--no-verify', '-m', `${this.label}: other version of ${file} from ${author}`)
      }
      writeFileSync(path, ownNewer ? text : copy)
      await this.must('add', '--', file)
      await this.must('commit', '-q', '--no-verify', '--allow-empty', '-m', `${this.label}: conflict in ${file} from ${author}`, '-m', conflictTrailer(file, this.flavor.trailer))
      outcome.conflicts.push(file)
      const who = this.flavor.human(file) ? 'a person settles the other, it is in the history' : 'sessions are asked to merge the other'
      this.deps.log(`${this.label}: ${folder} ${file} of this machine met the network's, with no common version: the newer is kept (${ownNewer ? "this machine's" : "the network's"}), ${who}`)
      meeting.joined()
      met = true
    }
    return met
  }

  /** The open conflicts met here in files the folder keeps apart now (`apart`, BTN-1745) end by one `settled` commit. */
  private async commitApart(): Promise<void> {
    const files = this.deps.apart?.() ?? []
    if (files.length === 0) return
    const { folder, author } = this.deps
    const open = await openConflicts((...args) => this.run(...args), folder, this.flavor)
    const ended = open.filter((conflict) => conflict.by === author && files.includes(conflict.file)).map((conflict) => conflict.file)
    if (ended.length === 0) return
    const title = `${this.label}: ${ended.join(', ')} kept apart on ${author}, the conflict ends`
    await this.must('commit', '-q', '--no-verify', '--allow-empty', '-m', title, '-m', ended.map((file) => `${this.flavor.settled}: ${file}`).join('\n'))
    this.deps.log(`${this.label}: ${folder} ${ended.join(', ')} kept apart from the network on this machine: the conflict met here ends`)
  }

  /** One round with the remote: fetch, take its history, tidy, push; `rejected` — someone pushed in between. */
  private async exchange(outcome: SyncOutcome): Promise<'pushed' | 'rejected' | 'failed'> {
    const { folder } = this.deps
    const upstream = `refs/remotes/origin/${MEMORY_BRANCH}`
    if (this.joined === null && this.flavor.firstMeetingConflicts) this.joined = (await this.run('rev-parse', '--verify', '-q', upstream)).code === 0
    const joining = this.joined === false
    // `--prune`: a remote made anew drops the old `origin/main`, else HEAD would look pushed already (BTN-1674).
    const fetched = await this.run('fetch', '-q', '--prune', 'origin')
    if (fetched.code !== 0) {
      this.origin = false
      this.deps.log(`${this.label}: ${folder} cannot reach its repository, the commits stay here: ${fetched.out.split('\n')[0]}`)
      return 'failed'
    }
    // Every git process counts, on Windows most (BTN-1870): both refs and how far apart they are by one process, which
    // fails when either is missing; then `show-ref` lists the ones that exist, and fails when neither does.
    const counts = this.fresh ? null : await this.run('rev-list', '--left-right', '--count', `${upstream}...HEAD`)
    this.fresh = false
    const apart = counts?.code === 0 ? /^(\d+)\s+(\d+)$/.exec(counts.out) : null
    // Unknown counts are taken as both sides ahead: a rebase and a count after it, as before the counts.
    const behind = Number(apart?.[1] ?? 1)
    let ahead = Number(apart?.[2] ?? 1)
    let remote = true
    let head = true
    if (apart === null) {
      const refs = await this.run('show-ref', '--head', upstream)
      const shown = refs.code === 0 ? refs.out.split('\n').map((line) => line.slice(line.indexOf(' ') + 1)) : []
      remote = shown.includes(upstream)
      head = shown.includes('HEAD')
    }
    let past: PastCommits | null = null
    if (remote && !head) {
      const taken = await this.run('checkout', '-q', '-B', MEMORY_BRANCH, upstream)
      if (taken.code !== 0) {
        this.deps.log(`${this.label}: ${folder} cannot take the repository's files: ${taken.out.split('\n')[0]}`)
        return 'failed'
      }
      ahead = 0
    } else if (remote && behind > 0) {
      // Before the rebase: after it the copy's last sync is no longer where the two part.
      if (this.flavor.index) {
        const parted = await this.run('merge-base', upstream, 'HEAD')
        past = { base: parted.code === 0 ? parted.out : null, network: upstream }
      }
      if (!(await this.rebase(upstream, outcome, joining))) return 'failed'
      // The replayed commits may have come out empty, or the settling added some.
      if (ahead > 0) ahead = Number(await this.must('rev-list', '--count', `${upstream}..HEAD`))
    } else if (remote && ahead > 0) {
      past = { base: upstream, network: upstream }
    }
    // Nothing here and nothing there: no root commit of `.gitattributes` alone, or a copy with history would have to
    // rebase all of it onto that (BTN-1674). The first copy with a file pushes its history as it is.
    if (!remote && !head) return 'pushed'
    if (remote) this.joined = true
    const tidied = await this.tidy(outcome.withheld, past)
    if (remote && ahead === 0 && !tidied) return 'pushed'
    const pushed = await this.run('push', '-q', 'origin', `HEAD:refs/heads/${MEMORY_BRANCH}`)
    if (pushed.code === 0) {
      this.joined = true
      this.deps.pushed?.()
      return 'pushed'
    }
    if (REJECTED.test(pushed.out)) return 'rejected'
    this.deps.log(`${this.label}: ${folder} cannot push to its repository, the commits stay here: ${pushRefusal(pushed.out)}`)
    return 'failed'
  }

  /**
   * Local commits onto the remote's; never left unfinished: a file changed on both sides takes its own version for the
   * rest of the rebase, so that it stays in the history, and is settled once the rebase is done (`settleMet`); anything
   * else aborts it.
   */
  private async rebase(upstream: string, outcome: SyncOutcome, joining: boolean): Promise<boolean> {
    const { folder } = this.deps
    const met = new Map<string, Met>()
    let step = await this.run('rebase', '-q', '--autostash', upstream)
    for (let n = 0; step.code !== 0; n++) {
      if (!this.rebasing() || n >= REBASE_STEPS) {
        if (this.rebasing()) await this.run('rebase', '--abort')
        this.deps.log(`${this.label}: ${folder} cannot rebase onto its repository, the local commits are kept: ${step.out.split('\n')[0]}`)
        return false
      }
      const unmerged = list((await this.must('diff', '--name-only', '--diff-filter=U', '-z')))
      if (unmerged.length === 0) {
        // The replayed commit came out empty once its conflict was settled.
        step = await this.run('rebase', '--skip')
        continue
      }
      if (!(await this.takeOwn(upstream, met))) {
        await this.run('rebase', '--abort')
        this.deps.log(`${this.label}: ${folder} cannot settle a conflict with its repository (${unmerged.join(', ')}): the local commits are kept`)
        return false
      }
      step = await this.run('rebase', '--continue')
    }
    await this.settleMet(met, outcome, joining)
    return true
  }

  /**
   * Every unmerged path of a stopped rebase takes the own version, the remote's kept in `met` for `settleMet`. During a
   * rebase stage 2 is the upstream's and stage 3 the commit being replayed. A side that deleted the file loses to the
   * side that changed it: only an uncontested deletion removes a record.
   */
  private async takeOwn(upstream: string, met: Map<string, Met>): Promise<boolean> {
    const listed = await this.run('ls-files', '-u', '-z')
    if (listed.code !== 0) return false
    const stages = new Map<string, Set<string>>()
    for (const entry of listed.out.split('\0')) {
      const match = /^\d+ [0-9a-f]+ ([123])\t(.+)$/s.exec(entry)
      if (match !== null) stages.set(match[2]!, (stages.get(match[2]!) ?? new Set()).add(match[1]!))
    }
    for (const [path, has] of stages) {
      const both = has.has('2') && has.has('3')
      if (both && path !== MEMORY_INDEX && !met.has(path)) {
        const remote = await this.stageText(path, '2')
        const base = has.has('1') ? await this.stageText(path, '1') : null
        if (remote === null || (has.has('1') && base === null)) return false
        met.set(path, { base, remote, remoteCommitted: await this.authored(upstream, path) })
      }
      const keep = await this.run('checkout', has.has('3') ? '--theirs' : '--ours', '--', path)
      if (keep.code !== 0 || (await this.run('add', '--', path)).code !== 0) return false
    }
    return true
  }

  /** The exact text of a stage of an unmerged path (`cat-file` would lose its trailing newlines to the runner's trim). */
  private async stageText(path: string, stage: '1' | '2'): Promise<string | null> {
    const scratch = join(this.deps.folder, SCRATCH)
    try {
      if ((await this.run('checkout-index', '-f', `--stage=${stage}`, `--prefix=${SCRATCH}/`, '--', path)).code !== 0) return null
      return readFileSync(join(scratch, path), 'utf8')
    } catch {
      return null
    } finally {
      rmSync(scratch, { recursive: true, force: true })
    }
  }

  /** When `path` was last committed on `ref`, by its author's time, which a rebase keeps; 0 — unknown. */
  private async authored(ref: string, path: string): Promise<number> {
    const time = Number((await this.run('log', '-1', '--format=%at', ref, '--', path)).out)
    return Number.isFinite(time) ? time * 1000 : 0
  }

  /**
   * The files the rebase met on both sides, each settled by `settleTexts` against the own version it ended with. A real
   * conflict gets two commits: the first puts the other version into the file, the second the newer one with the
   * trailer (`conflictTrailer`), so the other is the second's parent wherever the history goes. A copy `joining` the
   * network keeps the network's version of a file met with no common one, never its own newer file (EKR-166): a new
   * machine's `settings.json`, just written by the CLI's installer, would otherwise replace the user's everywhere.
   */
  private async settleMet(met: ReadonlyMap<string, Met>, outcome: SyncOutcome, joining: boolean): Promise<void> {
    const { folder, author } = this.deps
    const finals = new Map<string, string>()
    const others = new Map<string, string>()
    for (const [path, sides] of met) {
      const at = join(folder, path)
      if (!existsSync(at)) continue
      const own = readFileSync(at, 'utf8')
      const ownCommitted = await this.authored('HEAD', path)
      const human = this.flavor.human(path)
      const merge = human ? async () => null : (base: string, mine: string, theirs: string) => this.mergeTexts(base, mine, theirs)
      let settled: Settled = await settleTexts({ ...sides, own, ownCommitted }, merge)
      const first = settled.kind === 'newer' && this.flavor.firstMeetingConflicts
      if (first) settled = joining ? { text: sides.remote, kind: 'conflict', newer: 'remote' } : { ...settled, kind: 'conflict' }
      if (settled.text !== own) finals.set(path, settled.text)
      if (settled.kind === 'conflict') {
        outcome.conflicts.push(path)
        finals.set(path, settled.text)
        if (settled.newer === 'own') others.set(path, sides.remote)
        const who = human ? 'a person settles the other, it is in the history' : 'sessions are asked to merge the other'
        const kept = first && joining ? "this machine joins the network: the network's version is kept" : 'the newer version is kept'
        this.deps.log(`${this.label}: ${folder} ${path} was changed on two machines: ${kept}, ${who}`)
      } else if (settled.kind !== 'same') {
        this.deps.log(`${this.label}: ${folder} ${path} was changed on two machines: ${settled.kind === 'merged' ? 'merged' : 'the newer version is kept, they had no common one'}`)
      }
    }
    if (others.size > 0) {
      for (const [path, text] of others) writeFileSync(join(folder, path), text)
      await this.must('add', '--', ...others.keys())
      await this.must('commit', '-q', '--no-verify', '-m', `${this.label}: other versions of ${[...others.keys()].join(', ')} from ${author}`)
    }
    if (finals.size === 0) return
    for (const [path, text] of finals) writeFileSync(join(folder, path), text)
    await this.must('add', '--', ...finals.keys())
    const merged = `${finals.size === 1 ? '1 file' : `${finals.size} files`} merged`
    const title = `${this.label}: ${outcome.conflicts.length > 0 ? `conflict in ${outcome.conflicts.join(', ')}` : merged} from ${author}`
    const trailers = outcome.conflicts.map((path) => conflictTrailer(path, this.flavor.trailer))
    await this.must('commit', '-q', '--no-verify', '--allow-empty', '-m', title, ...(trailers.length > 0 ? ['-m', trailers.join('\n')] : []))
  }

  /** A three-way merge of texts by `git merge-file`; `null` — the same lines changed on both sides. */
  private async mergeTexts(base: string, own: string, remote: string): Promise<string | null> {
    const scratch = join(this.deps.folder, SCRATCH)
    mkdirSync(scratch, { recursive: true })
    try {
      writeFileSync(join(scratch, 'own'), own)
      writeFileSync(join(scratch, 'base'), base)
      writeFileSync(join(scratch, 'remote'), remote)
      const merged = await this.run('merge-file', '-q', `${SCRATCH}/own`, `${SCRATCH}/base`, `${SCRATCH}/remote`)
      return merged.code === 0 ? readFileSync(join(scratch, 'own'), 'utf8') : null
    } finally {
      rmSync(scratch, { recursive: true, force: true })
    }
  }

  /**
   * `.gitattributes` and `MEMORY.md` as the folder's files call for them, committed when they changed. A withheld file
   * the repository does not have yet gets no index line: the other copies would drop it again at once. `past` — the
   * commits the sync's changes are counted from, `null` when it has none. `true` — committed.
   */
  private async tidy(withheld: readonly string[], past: PastCommits | null): Promise<boolean> {
    const { folder } = this.deps
    const paths: string[] = []
    const attributes = join(folder, '.gitattributes')
    const had = existsSync(attributes) ? readFileSync(attributes, 'utf8') : ''
    if (!withheld.includes('.gitattributes')) {
      const lines = had.split(/\r?\n/)
      const missing = this.flavor.attributes.split('\n').filter((line) => line !== '' && !lines.includes(line))
      if (missing.length > 0) {
        writeFileSync(attributes, `${had}${had === '' || had.endsWith('\n') ? '' : '\n'}${missing.join('\n')}\n`)
        paths.push('.gitattributes')
      }
    }
    const index = join(folder, MEMORY_INDEX)
    if (this.flavor.index && !withheld.includes(MEMORY_INDEX)) {
      const unknown: string[] = []
      for (const path of withheld) if ((await this.run('cat-file', '-e', `HEAD:${path}`)).code !== 0) unknown.push(path)
      const files = recordFiles(folder)
      for (const path of unknown) files.delete(path)
      const before = existsSync(index) ? readFileSync(index, 'utf8') : null
      const known = past === null || before === null ? null : await indexPast((...args) => this.run(...args), before, files, past)
      const after = reindex(before ?? '', files, known)
      if (after !== (before ?? '').replace(/\r\n/g, '\n') && !(before === null && after === '')) {
        writeFileSync(index, after)
        paths.push(MEMORY_INDEX)
      }
    }
    if (paths.length === 0) return false
    await this.must('add', '--', ...paths)
    const title = `${this.label}: ${this.flavor.index ? 'index' : 'attributes'} from ${this.deps.author}`
    const committed = await this.run('commit', '-q', '--no-verify', '-m', title)
    if (committed.code === 0) return true
    // A file written back to what the history has: nothing to commit, asked only then.
    if ((await this.run('diff', '--cached', '--quiet')).code === 0) return false
    throw new Error(`git commit: ${committed.out}`)
  }

  private watchFolder(): void {
    if (this.unwatch !== null) return
    const watch = this.deps.watch ?? defaultWatch
    try {
      this.unwatch = watch(this.deps.folder, () => this.touched(), this.flavor.nested)
    } catch (error) {
      this.deps.log(`${this.label}: ${this.deps.folder} cannot be watched, it syncs on calls only: ${(error as Error).message}`)
    }
  }
}

function defaultSchedule(run: () => void, ms: number): () => void {
  const timer = setTimeout(run, ms)
  timer.unref?.()
  return () => clearTimeout(timer)
}

function defaultWatch(folder: string, changed: () => void, nested: boolean): () => void {
  const watcher = watchWhileThere(folder, { recursive: nested }, (name) => {
    if (name?.split(/[\\/]/)[0] !== '.git') changed()
  })
  return () => watcher.close()
}

/** Every record file of the folder, read: what `MEMORY.md` indexes. */
function recordFiles(folder: string): Map<string, MemoryFact> {
  const files = new Map<string, MemoryFact>()
  for (const name of readdirSync(folder).sort()) {
    if (!name.endsWith('.md') || name === MEMORY_INDEX) continue
    const text = readText(join(folder, name))
    if (text !== null) files.set(name, parseMemoryFile(text, name.slice(0, -'.md'.length)))
  }
  return files
}

function readText(path: string): string | null {
  try {
    const stat = statSync(path)
    return stat.isFile() && stat.size <= SCAN_LIMIT ? readFileSync(path, 'utf8') : null
  } catch {
    return null
  }
}

function writeIfOther(path: string, text: string): void {
  if (!existsSync(path) || readFileSync(path, 'utf8') !== text) writeFileSync(path, text)
}

function list(out: string): string[] {
  return out.split('\0').filter((path) => path !== '')
}

/** `diff --name-status -z` as `--name-only` would list it: a rename or a copy by its new path. */
function statusList(out: string): { status: string; path: string }[] {
  const fields = list(out)
  const entries: { status: string; path: string }[] = []
  for (let at = 0; at < fields.length; ) {
    const status = fields[at]!.charAt(0)
    const paths = status === 'R' || status === 'C' ? 2 : 1
    entries.push({ status, path: fields[at + paths]! })
    at += 1 + paths
  }
  return entries
}

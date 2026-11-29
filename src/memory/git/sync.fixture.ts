import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach } from 'vitest'
import { runGit } from '../../git/run.js'
import { memoryFile } from '../record.js'
import { quietGit } from './quiet-git.fixture.js'
import { MEMORY_BRANCH, MemorySync } from './sync.js'

/** The test's folder, its bare repository and `MemorySync`'s log lines, made anew before each test by `syncFixture`. */
export let root: string
export let bare: string
export let logs: string[]

const identity = {
  GIT_CONFIG_COUNT: '2',
  GIT_CONFIG_KEY_0: 'user.name',
  GIT_CONFIG_VALUE_0: 'John Doe',
  GIT_CONFIG_KEY_1: 'core.hooksPath',
  GIT_CONFIG_VALUE_1: 'no-hooks',
}

export const git = async (cwd: string, ...args: string[]) => {
  const result = await runGit(cwd, args, { ...identity, GIT_AUTHOR_EMAIL: 'john.doe@example.com', GIT_COMMITTER_EMAIL: 'john.doe@example.com' })
  if (result.code !== 0) throw new Error(`git ${args.join(' ')}: ${result.out}`)
  return result.out
}

/** The `MemorySync` tests' setup, shared by their files so that each topic runs in a worker of its own (BTN-1836). */
export function syncFixture(): void {
  quietGit()
  beforeEach(async () => {
    root = mkdtempSync(join(tmpdir(), 'even-keel-memory-sync-'))
    bare = join(root, 'project.git')
    logs = []
    await git(root, 'init', '-q', '--bare', '-b', MEMORY_BRANCH, bare)
  })
  afterEach(() => {
    rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 })
  })
}

export interface Copy {
  folder: string
  sync: MemorySync
  timers: { run: () => void; ms: number }[]
  /** The git commands `sync` ran, by name, in order. */
  commands: string[]
}

export function copy(name: string, remote = bare): Copy {
  const folder = join(root, name)
  const timers: Copy['timers'] = []
  const commands: string[] = []
  const sync = new MemorySync({
    folder,
    remote,
    author: name,
    git: (cwd, args, env) => (commands.push(args[0]!), runGit(cwd, args, env)),
    log: (line) => logs.push(line),
    schedule: (run, ms) => {
      const drop = () => timers.includes(timer) && timers.splice(timers.indexOf(timer), 1)
      const timer = { run: () => (drop(), run()), ms }
      timers.push(timer)
      return () => void drop()
    },
    watch: () => () => {},
  })
  return { folder, sync, timers, commands }
}

export const record = (name: string, description: string, body = 'Body.') => memoryFile({ name, description, type: 'project', body })
/** A record as the CLI writes it, with the service fields it adds itself. */
export const cli = (body: string, modified: string, session = 'b1e2d3c4') =>
  `---\nname: tone\ndescription: Short answers\nmetadata:\n  node_type: memory\n  type: feedback\n  originSessionId: ${session}\n  modified: ${modified}\n---\n\n${body}\n`
export const write = (at: Copy, file: string, text: string) => writeFileSync(join(at.folder, file), text)
export const read = (at: Copy, file: string) => readFileSync(join(at.folder, file), 'utf8')
export const files = (at: Copy) => readdirSync(at.folder).filter((name) => name !== '.git').sort()
export const inBare = async () => (await git(bare, 'ls-tree', '--name-only', MEMORY_BRANCH)).split('\n').sort()

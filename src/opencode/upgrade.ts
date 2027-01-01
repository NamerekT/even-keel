import { join, posix, win32 } from 'node:path'
import { npmGlobalFolder, type InstallPlace } from '../agent/installable.js'
import { fail, notice, type Notice } from '../notice/notice.js'
import { OPENCODE } from './name.js'
import { OPENCODE_PACKAGE } from './release.js'
import { majorOf } from './version.js'

/**
 * The move of this machine's own OpenCode 1.x to OpenCode 2 (BTN-2730), which the page starts: `opencode-ai` out,
 * `@opencode/cli` in, both through npm. Account folders move by themselves at the first command of 2.x (`move.ts`).
 */

/** Why the machine cannot move by itself; the page then gives the commands to run by hand. */
export type OpenCodeMoveBlocker = 'bin' | 'notNpm' | 'notWritable'
export type OpenCodeMoveState = 'ready' | 'waiting' | 'copying' | 'installing' | 'done' | 'failed'

export interface OpenCodeMoveView {
  /** The version of the machine's own OpenCode: 1.x till it is moved, the new one once `done`. */
  version: string
  commands: string[]
  blocker?: OpenCodeMoveBlocker
  state: OpenCodeMoveState
  /** What npm printed, the last `OUTPUT_MAX` characters. */
  output: string
  error?: Notice
}

const OLD_PACKAGE = 'opencode-ai'
const OUTPUT_MAX = 20_000
/** How often a waiting move looks whether the last turn has ended. */
const POLL_MS = 5_000
/** What npm says on Windows about a file a running program holds. */
const HELD_FILE = /\b(EBUSY|EPERM)\b/

export function moveCommands(target: string): string[] {
  return [`npm uninstall -g ${OLD_PACKAGE}`, `npm install -g ${OPENCODE_PACKAGE}@${target}`]
}

export interface NpmPlace extends InstallPlace {
  /** The file's text; `undefined` — there is none. */
  read: (file: string) => string | undefined
}

/** The version of 1.x npm can replace here, or why it cannot. */
export function openCodeNpmState(place: NpmPlace): { version: string } | { blocker: OpenCodeMoveBlocker } {
  if (place.env.EVEN_KEEL_OPENCODE_BIN) return { blocker: 'bin' }
  const folder = npmGlobalFolder(place.env, place.execPath, place.platform, place.configuredPrefix)
  const version = versionOf(place.read((place.platform === 'win32' ? win32 : posix).join(folder, OLD_PACKAGE, 'package.json')))
  if (version === undefined || majorOf(version) !== 1) return { blocker: 'notNpm' }
  return place.container || !place.writable(folder) ? { blocker: 'notWritable' } : { version }
}

function versionOf(manifest: string | undefined): string | undefined {
  try {
    const version: unknown = JSON.parse(manifest ?? '').version
    return typeof version === 'string' ? version : undefined
  } catch {
    return undefined
  }
}

/** The database of the person's own OpenCode, outside every account folder: `xdg-basedir`'s paths on every system. */
export function personalDatabase(env: NodeJS.ProcessEnv, home: string): string {
  return join(env.XDG_DATA_HOME || join(home, '.local', 'share'), 'opencode', 'opencode.db')
}

export interface OpenCodeUpgradeOptions {
  /** The version installed: the checked one. */
  target: string
  platform: NodeJS.Platform
  /** The version of the machine's own OpenCode as last read; `null` — none. */
  own: () => string | null
  /** `openCodeNpmState` of this machine. */
  npm: () => { version: string } | { blocker: OpenCodeMoveBlocker }
  /** The agent's turns here: `hold` lets no new one start till the function it gives is called. */
  turns: { hold(): () => void; busy(): Promise<boolean> }
  /** The copy of the person's own database; throws when it could not be made. */
  database: () => Promise<void>
  /** The version a move began from, kept across restarts till an OpenCode answers here again. */
  begun: { read: () => Promise<string | undefined>; write: (from: string | undefined) => Promise<void> }
  /** One npm command; `false` — it failed. */
  run: (command: string, output: (text: string) => void) => Promise<boolean>
  /** The version of the CLI found now, read anew; `null` — none answers. */
  installed: () => Promise<string | null>
  /** The title of a CLI whose install is under way: two installs do not share npm's global folder. */
  otherInstall: () => string | undefined
  onChange: () => void
  /** After the move, however it ended: the CLIs are looked for and asked their version again. */
  onEnd: () => Promise<void>
  sleep: (ms: number) => Promise<void>
  log: (line: string) => void
}

const under = (state: OpenCodeMoveState) => state === 'waiting' || state === 'copying' || state === 'installing'

export class OpenCodeUpgrade {
  private current: OpenCodeMoveView | undefined

  constructor(private readonly options: OpenCodeUpgradeOptions) {}

  /** A copy, `undefined` — nothing to move and no move to tell of. */
  view(): OpenCodeMoveView | undefined {
    const current = this.current
    if (current !== undefined && under(current.state)) return { ...current }
    const own = this.options.own()
    const major = own === null ? undefined : majorOf(own)
    // A failed move that left no OpenCode still says so; one a person has finished by hand since does not.
    if (current !== undefined && (current.state === 'done' ? major !== 1 : major === 1 || major === undefined)) return { ...current }
    if (own === null || major !== 1) return undefined
    const npm = this.options.npm()
    return { version: own, commands: moveCommands(this.options.target), state: 'ready', output: '', ...('blocker' in npm && { blocker: npm.blocker }) }
  }

  moving(): boolean {
    return this.current !== undefined && under(this.current.state)
  }

  /** What keeps a new session of `provider` from starting here while its CLI is moved. */
  blocked(provider: string): Notice | undefined {
    return provider === OPENCODE && this.moving() ? notice('agent.opencodeMoving', {}) : undefined
  }

  start(): void {
    if (this.moving()) throw fail('openCodeMove.running', {})
    if (this.view() === undefined) throw fail('openCodeMove.none', {})
    const npm = this.options.npm()
    if ('blocker' in npm) throw fail('openCodeMove.manual', {})
    const installing = this.options.otherInstall()
    if (installing !== undefined) throw fail('agent.installRunning', { title: installing })
    this.options.log(`opencode: moving ${npm.version} to ${this.options.target}`)
    this.begin(npm.version, (view) => this.replace(view, npm.version))
  }

  /** At the service's start: finishes a move that a restart left without an OpenCode here (BTN-2756). */
  async resume(): Promise<void> {
    const from = await this.options.begun.read()
    if (from === undefined) return
    if ((await this.options.installed()) !== null) return this.options.begun.write(undefined)
    if (this.moving()) return
    this.options.log(`opencode: finishing the move of ${from} to ${this.options.target} cut short`)
    this.begin(from, (view) => this.swap(view, from))
  }

  private begin(previous: string, work: (view: OpenCodeMoveView) => Promise<Notice | undefined>): void {
    const view: OpenCodeMoveView = { version: previous, commands: moveCommands(this.options.target), state: 'waiting', output: '' }
    this.current = view
    void this.move(view, work)
  }

  private async move(view: OpenCodeMoveView, work: (view: OpenCodeMoveView) => Promise<Notice | undefined>): Promise<void> {
    const release = this.options.turns.hold()
    let error: Notice | undefined
    this.options.onChange()
    try {
      while (await this.options.turns.busy()) await this.options.sleep(POLL_MS)
      error = await work(view)
    } catch (thrown) {
      error = notice('openCodeMove.failed', {}, { detail: (thrown as Error).message })
    } finally {
      release()
    }
    await this.options.onEnd().catch((thrown: unknown) => this.options.log(`opencode: after the move: ${String(thrown)}`))
    await this.forget().catch((thrown: unknown) => this.options.log(`opencode: after the move: ${String(thrown)}`))
    if (error !== undefined) view.error = error
    view.state = error === undefined ? 'done' : 'failed'
    this.options.log(error === undefined ? `opencode: moved to ${view.version}` : `opencode: the move failed (${error.code})`)
    this.options.onChange()
  }

  /** With no OpenCode left the next start finishes the move, so only one that answers ends it. */
  private async forget(): Promise<void> {
    if ((await this.options.installed()) !== null) await this.options.begun.write(undefined)
  }

  /** The copy, the removal and the install; the error to show, `undefined` — moved. */
  private async replace(view: OpenCodeMoveView, previous: string): Promise<Notice | undefined> {
    this.step(view, 'copying')
    try {
      await this.options.database()
    } catch (error) {
      return notice('openCodeMove.copyFailed', {}, { detail: (error as Error).message })
    }
    await this.options.begun.write(previous)
    return this.swap(view, previous)
  }

  private async swap(view: OpenCodeMoveView, previous: string): Promise<Notice | undefined> {
    this.step(view, 'installing')
    const [remove, install] = moveCommands(this.options.target) as [string, string]
    if (!(await this.run(view, remove))) {
      // A removal cut short may have taken the package apart.
      const npm = this.options.npm()
      if ('blocker' in npm && npm.blocker === 'notNpm') return this.restore(view, previous)
      const held = this.options.platform === 'win32' && HELD_FILE.test(view.output)
      return held ? notice('openCodeMove.inUse', {}) : notice('openCodeMove.removeFailed', {})
    }
    if (await this.run(view, install)) {
      const found = await this.options.installed()
      if (found !== null && majorOf(found) === 2) {
        view.version = found
        return undefined
      }
    }
    return this.restore(view, previous)
  }

  /** 1.x back as it was, so the machine is not left without OpenCode. */
  private async restore(view: OpenCodeMoveView, previous: string): Promise<Notice> {
    // What got in of the new package holds the `opencode` command, and npm would refuse the old one.
    await this.run(view, `npm uninstall -g ${OPENCODE_PACKAGE}`)
    const back = await this.run(view, `npm install -g ${OLD_PACKAGE}@${previous}`)
    return back ? notice('openCodeMove.restored', { version: previous }) : notice('openCodeMove.lost', { version: previous })
  }

  private step(view: OpenCodeMoveView, state: OpenCodeMoveState): void {
    view.state = state
    this.options.onChange()
  }

  private run(view: OpenCodeMoveView, command: string): Promise<boolean> {
    const append = (text: string) => {
      view.output = (view.output + text).slice(-OUTPUT_MAX)
      this.options.onChange()
    }
    return this.options.run(command, append)
  }
}

// Even Keel installed on this computer by the app (docs/desktop/setup.md): Node.js with winget, then the ordinary
// `npm install --global even-keel` and `even-keel install`. What the steps do is theirs; here only their order.
import { win32 } from 'node:path'
import type { Here, HubOfMachine, NodeFound, NodeHere } from './here.js'
import type { Ran, RunOptions } from './run.js'
import { Steps, type StepsView } from './steps.js'

export type SetupStep = 'node' | 'package' | 'service' | 'page'

/** `nodeHidden` — installed, yet not found; `restart` — Windows wants a restart first. */
export type SetupFailure = 'offline' | 'refused' | 'restart' | 'node' | 'nodeHidden' | 'package' | 'service' | 'page'

type Asked =
  /** The person decides about Node.js: `old` — the version there is, too old. */
  | { at: 'node'; old: string | null; winget: boolean }
  | { at: 'hub'; url: string }
  | ({ at: 'machine' } & HubOfMachine)
  | { at: 'taken'; port: number }

export type SetupView = { at: 'checking' } | StepsView<SetupStep, SetupFailure> | Asked

export interface SetupDeps {
  here(): Promise<Here>
  /** The address of an Even Keel just installed. */
  url(): string
  /** Read anew at every call, with what was installed since the app's start. */
  node(): Promise<NodeHere>
  winget(): boolean
  /** Runs a command with no window; `heard` gets all it has printed so far. */
  run(command: string[], heard: (output: string) => void, options?: Pick<RunOptions, 'node' | 'stop'>): Promise<Ran>
  /** `true` — the connection to the internet went away before `done`. */
  lost(done: AbortSignal): Promise<boolean>
  /** Whether Even Keel answers there, waiting up to `ms`. */
  answers(url: string, ms: number): Promise<boolean>
}

const WINGET = ['winget', 'install', '--id', 'OpenJS.NodeJS.LTS', '-e', '--source', 'winget', '--accept-source-agreements', '--accept-package-agreements', '--disable-interactivity']
const PACKAGE = 'even-keel'
/** `even-keel install` has waited 30 s of its own by then. */
const PAGE_MS = 90_000

export class LocalSetup extends Steps<SetupStep, SetupFailure, Asked> {
  private node: NodeFound | null = null
  private url = ''
  /** What starts the Even Keel that is here already. */
  private start: string[] | null = null

  constructor(
    private readonly deps: SetupDeps,
    changed: () => void,
    /** Even Keel answers at the address. */
    private readonly ready: (url: string) => void,
  ) {
    super(changed)
  }

  /** The first press, and "Check again": looks at the computer and goes on as far as nothing has to be asked. */
  begin(): Promise<void> {
    return this.alone(async () => {
      this.show({ at: 'checking' })
      const here = await this.deps.here()
      if (here.kind === 'machine') return this.show({ at: 'machine', hub: here.hub, page: here.page })
      if (here.kind === 'taken') return this.show({ at: 'taken', port: here.port })
      if (here.kind === 'hub') {
        this.url = here.url
        this.start = here.start
        return this.show({ at: 'hub', url: here.url })
      }
      const { node, old } = await this.deps.node()
      if (node === null) return this.show({ at: 'node', old, winget: this.deps.winget() })
      this.node = node
      this.start = null
      await this.go(['package', 'service', 'page'])
    })
  }

  /** The person agreed to it. */
  installNode(): Promise<void> {
    return this.alone(async () => {
      if (this.view.at !== 'node') return
      this.start = null
      await this.go(['node', 'package', 'service', 'page'])
    })
  }

  /** Opens the Even Keel that is here already, started first when it does not answer. */
  openHub(): Promise<void> {
    return this.alone(async () => {
      if (this.view.at === 'hub') await this.go(['page'])
    })
  }

  protected done(): void {
    this.ready(this.url)
  }

  protected take(step: SetupStep): Promise<SetupFailure | null> {
    if (step === 'node') return this.takeNode()
    if (step === 'package') return this.takePackage()
    return step === 'service' ? this.takeService() : this.takePage()
  }

  private async takeNode(): Promise<SetupFailure | null> {
    // Installed by hand since the last try.
    this.node = (await this.deps.node()).node
    if (this.node !== null) return null
    const ran = await this.run(WINGET)
    this.node = (await this.deps.node()).node
    return this.node === null ? nodeFailureOf(ran) : null
  }

  private async takePackage(): Promise<SetupFailure | null> {
    const { path, npm } = this.node!
    const done = new AbortController()
    const stop = new AbortController()
    void this.deps.lost(done.signal).then((lost) => {
      if (lost) stop.abort()
    })
    const ran = await this.run([path, npm, 'install', '--global', `${PACKAGE}@latest`, '--no-audit', '--no-fund'], stop.signal)
    done.abort()
    if (ran.code === 0) return null
    if (stop.signal.aborted) return 'offline'
    return OFFLINE.test(ran.output) ? 'offline' : 'package'
  }

  private async takeService(): Promise<SetupFailure | null> {
    const { path, npm } = this.node!
    const root = await this.run([path, npm, 'root', '--global'])
    if (root.code !== 0) return 'service'
    const ran = await this.run([path, win32.join(root.output.trim(), PACKAGE, 'dist', 'src', 'cli.js'), 'install'])
    if (ran.code !== 0) return 'service'
    this.url = this.deps.url()
    return null
  }

  private async takePage(): Promise<SetupFailure | null> {
    if (await this.deps.answers(this.url, 0)) return null
    if (this.start !== null) await this.run(this.start)
    return (await this.deps.answers(this.url, PAGE_MS)) ? null : 'page'
  }

  private run(command: string[], stop?: AbortSignal): Promise<Ran> {
    return this.deps.run(command, (output) => this.printed(output), { node: this.node?.path, stop })
  }
}

const OFFLINE = /\b(?:ENOTFOUND|EAI_AGAIN|ETIMEDOUT|ECONNRESET|ECONNREFUSED|ENETUNREACH|EHOSTUNREACH|ERR_SOCKET_TIMEOUT)\b/

/** `winget error <code>` names each. The installer's own code (1602 — the person said no) is only in the text. */
const REFUSED = [0x8a15010c, 0x800704c7]
const NO_NETWORK = [0x8a150008, 0x8a150107]
const RESTART = [0x8a150109, 0x8a15010a, 0x8a15010b]
const THERE_ALREADY = [0, 0x8a15002b, 0x8a150061]
/** WinINet's errors: no such name, no connection, a connection lost. */
const isWinInet = (code: number) => code >= 0x80072ee0 && code <= 0x80072eff

/** Why there is no Node.js after winget. */
export function nodeFailureOf({ code, output }: Ran): SetupFailure {
  if (code === null) return 'node'
  if (REFUSED.includes(code) || /\b(?:1602|1223)\b/.test(output)) return 'refused'
  if (NO_NETWORK.includes(code) || isWinInet(code)) return 'offline'
  if (RESTART.includes(code)) return 'restart'
  return THERE_ALREADY.includes(code) ? 'nodeHidden' : 'node'
}

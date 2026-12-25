// A hub in Docker, alone or with machines (docs/desktop/docker.md): our own Compose files in a folder of the person's,
// then `docker compose` as anybody would run it there.
import { composeOf, hubIn, IMAGE, isComposeFile, isMainFile, MACHINES_PORT, PAGE_PORT, pathsOf, projectNameOf, templateOf, type ComposeHub, type Ports } from './compose.js'
import type { RunOptions, Told } from './run.js'
import { Steps, type StepsView } from './steps.js'

export type DockerStep = 'image' | 'files' | 'start' | 'machines'

/** `docker` — it stopped on the way; `files` — ours did not come; `folder` — nothing can be written there. */
export type DockerFailure = 'offline' | 'docker' | 'image' | 'files' | 'folder' | 'port' | 'start' | 'page' | 'join'

/** `none` — not installed; `windows` — it runs Windows containers. */
export type DockerTrouble = 'none' | 'stopped' | 'denied' | 'windows'

type Asked =
  | { at: 'docker'; why: DockerTrouble }
  /** `machines` — beside the hub; other `ports` than the usual ones — those are taken. */
  | { at: 'options'; machines: number; folder: string; ports: Ports }
  /** Compose files are there already; `hub` — an Even Keel's, which can be started. */
  | { at: 'existing'; folder: string; hub: boolean }
  /** `env` — the file with the owner key; `null` — the key is somewhere else. */
  | { at: 'done'; url: string; env: string | null }

export type DockerView = { at: 'checking' } | StepsView<DockerStep, DockerFailure> | Asked

export interface DockerDeps {
  /** The folder offered first. */
  folder: string
  /** Whether there is a `docker` to run. */
  there(): Promise<boolean>
  run(args: string[], heard?: (output: string) => void, options?: Pick<RunOptions, 'cwd' | 'input' | 'stop'> & { limitMs?: number }): Promise<Told>
  /** `true` — the connection to the internet went away before `done`. */
  lost(done: AbortSignal): Promise<boolean>
  /** The names in the folder; none when it is not there. */
  list(folder: string): string[]
  taken(port: number): Promise<boolean>
  /** A new owner key. */
  key(): string
  /** `null` — it did not come. */
  fetch(url: string): Promise<string | null>
  /** Writes every file or none, over nothing; makes the folder. */
  write(folder: string, files: Record<string, string>): void
  /** Whether Even Keel answers there, waiting up to `ms`. */
  answers(url: string, ms: number): Promise<boolean>
  /** A query of the hub's API with the owner key. */
  ask<T>(url: string, key: string, name: string, body: object): Promise<T>
  /** Signs the app in; its cookie stays with the app. */
  signIn(url: string, key: string): Promise<void>
}

/** More are added by hand, as the guide says. */
export const MOST_MACHINES = 5

export const PAGE_MS = 90_000
/** Docker Desktop holds a command while it starts. */
const VERSION_MS = 20_000
const LABEL = 'com.docker.compose.project'
const SOURCES = 'https://raw.githubusercontent.com/NamerekT/even-keel'
/** The string comes on the standard input, so no command line of this computer has it. A machine with a hub keeps it. */
const JOIN = 'test -f "$HOME/.local/share/even-keel/state/machine-link.json" && exit 0; IFS= read -r line; exec even-keel join "$line"'

const urlOf = (port: number): string => `http://localhost:${port}`

/** What a command's words say of Docker itself; `null` — the trouble is another one. */
export function troubleOf(output: string): 'stopped' | 'denied' | null {
  if (/permission denied while trying to connect|docker_?engine.*access is denied/i.test(output)) return 'denied'
  return /failed to connect to the docker API|cannot connect to the docker daemon|is the docker daemon running|error during connect/i.test(output) ? 'stopped' : null
}

/**
 * An `EOF` counts only behind the words of a transfer: alone it is Docker itself that stopped, and after "failed to
 * register layer" the download was whole.
 */
const OFFLINE = new RegExp(
  [
    'no such host|(?:dial|read|write) tcp|i/o timeout|handshake timeout|network is unreachable|connection reset',
    'client connection lost|Client\\.Timeout',
    '(?:short read|failed to copy): .*EOF',
    'https?://[^"\\s]+"?: (?:unexpected )?EOF',
  ].join('|'),
  'i',
)
const PORT = /port is already allocated|ports are not available|address already in use|bind: /i

export class DockerSetup extends Steps<DockerStep, DockerFailure, Asked> {
  private machines = 0
  private folder: string
  private ports: Ports = { page: PAGE_PORT, machines: MACHINES_PORT }
  /** Of the image that was pulled. */
  private version = ''
  private hub: ComposeHub | null = null

  constructor(
    private readonly deps: DockerDeps,
    changed: () => void,
  ) {
    super(changed)
    this.folder = deps.folder
  }

  /** The first press, and "Check again". */
  begin(): Promise<void> {
    return this.alone(async () => {
      this.show({ at: 'checking' })
      const why = await this.trouble()
      if (why !== null) return this.show({ at: 'docker', why })
      this.ports = await this.freePorts()
      await this.look()
    })
  }

  /** The hub alone or with machines. */
  choose(machines: 0 | 1): void {
    if (this.view.at !== 'options') return
    this.machines = machines === 0 ? 0 : Math.max(1, this.machines)
    this.offer()
  }

  more(by: 1 | -1): void {
    if (this.view.at !== 'options' || this.machines === 0) return
    this.machines = Math.min(MOST_MACHINES, Math.max(1, this.machines + by))
    this.offer()
  }

  putInto(folder: string): Promise<void> {
    return this.alone(async () => {
      if (this.view.at !== 'options' && this.view.at !== 'existing') return
      this.folder = folder
      await this.look()
    })
  }

  install(): Promise<void> {
    return this.alone(async () => {
      if (this.view.at !== 'options') return
      const { page, machines } = this.ports
      this.ports = await this.freePorts()
      // Taken since they were shown: the person sees the new ones first.
      if (page !== this.ports.page || machines !== this.ports.machines) return this.offer()
      if (this.filesHere().length > 0) return this.look()
      await this.go(['image', 'files', 'start', ...(this.machines > 0 ? ['machines' as const] : [])])
    })
  }

  /** The person agreed to it: the folder's files stay as they are. */
  startExisting(): Promise<void> {
    return this.alone(async () => {
      if (this.view.at !== 'existing' || this.hub === null) return
      await this.go(['start', ...(this.hub.machines.length > 0 ? ['machines' as const] : [])])
    })
  }

  /** The address of the page, with the app signed in there; `null` — there is none yet. */
  async open(): Promise<string | null> {
    if (this.view.at !== 'done' || this.hub === null) return null
    const { url } = this.view
    // Without it the page asks for the key, and the person has seen where it is.
    await this.deps.signIn(url, this.hub.key).catch(() => {})
    return url
  }

  protected take(step: DockerStep): Promise<DockerFailure | null> {
    if (step === 'image') return this.takeImage()
    if (step === 'files') return this.takeFiles()
    return step === 'start' ? this.takeStart() : this.takeMachines()
  }

  protected done(): void {
    const env = this.deps.list(this.folder).includes('.env') ? pathsOf(this.folder).join(this.folder, '.env') : null
    this.show({ at: 'done', url: urlOf(this.hub!.port), env })
  }

  private async trouble(): Promise<DockerTrouble | null> {
    if (!(await this.deps.there())) return 'none'
    const { code, output, stdout } = await this.deps.run(['version', '--format', '{{.Server.Os}}'], undefined, { limitMs: VERSION_MS })
    if (code !== 0) return troubleOf(output) ?? 'stopped'
    return stdout.trim() === 'windows' ? 'windows' : null
  }

  private async freePorts(): Promise<Ports> {
    const free = async (usual: number): Promise<number> => {
      for (let port = usual; ; port += 10) if (!(await this.deps.taken(port))) return port
    }
    return { page: await free(PAGE_PORT), machines: await free(MACHINES_PORT) }
  }

  private filesHere = (): string[] => this.deps.list(this.folder).filter(isComposeFile)

  private async look(): Promise<void> {
    const files = this.filesHere()
    if (files.length === 0) return this.offer()
    this.hub = files.some(isMainFile) ? hubIn((await this.config()).stdout) : null
    this.show({ at: 'existing', folder: this.folder, hub: this.hub !== null })
  }

  private offer(): void {
    this.show({ at: 'options', machines: this.machines, folder: this.folder, ports: this.ports })
  }

  /** Has the owner key in it: never shown. */
  private config(): Promise<Told> {
    return this.deps.run(['compose', 'config', '--format', 'json'], undefined, { cwd: this.folder })
  }

  private async takeImage(): Promise<DockerFailure | null> {
    const done = new AbortController()
    const stop = new AbortController()
    void this.deps.lost(done.signal).then((lost) => {
      if (lost) stop.abort()
    })
    const pulled = await this.deps.run(['pull', IMAGE], (output) => this.printed(output), { stop: stop.signal })
    done.abort()
    if (stop.signal.aborted) return 'offline'
    if (pulled.code !== 0) return failureOf(pulled, 'image')
    const told = await this.deps.run(['run', '--rm', IMAGE, 'sh', '-c', 'cat "$(npm root -g)/even-keel/package.json"'])
    if (told.code !== 0) {
      this.printed(told.output)
      return failureOf(told, 'image')
    }
    this.version = /"version": *"([^"]+)"/.exec(told.stdout)?.[1] ?? ''
    return this.version === '' ? 'image' : null
  }

  private async takeFiles(): Promise<DockerFailure | null> {
    const template = await this.deps.fetch(`${SOURCES}/v${this.version}/${templateOf(this.machines)}`)
    if (template === null) return 'files'
    const there = await Promise.all([this.projects(['ps', '-a']), this.projects(['volume', 'ls'])])
    const env = [
      '# The owner key opens the page of Even Keel: keep this file private.',
      `COMPOSE_PROJECT_NAME=${projectNameOf(this.folder, there.flat())}`,
      `EVEN_KEEL_TOKEN=${this.deps.key()}`,
      '',
    ]
    try {
      this.deps.write(this.folder, { 'compose.yaml': composeOf(template, this.machines, this.ports), '.env': env.join('\n') })
      return null
    } catch (error) {
      this.printed(String(error))
      return 'folder'
    }
  }

  /** The Compose projects that have a container or a volume. */
  private async projects(list: string[]): Promise<string[]> {
    const { stdout } = await this.deps.run([...list, '--filter', `label=${LABEL}`, '--format', `{{.Label "${LABEL}"}}`])
    return stdout.split(/\r?\n/).filter((name) => name !== '')
  }

  private async takeStart(): Promise<DockerFailure | null> {
    // Anew at every try: the person may have mended the files.
    const config = await this.config()
    if (config.code !== 0) this.printed(config.output)
    this.hub = hubIn(config.stdout)
    if (this.hub === null) return failureOf(config, 'start')
    const ran = await this.deps.run(['compose', 'up', '-d'], (output) => this.printed(output), { cwd: this.folder })
    if (ran.code !== 0) return failureOfStart(ran)
    return (await this.deps.answers(urlOf(this.hub.port), PAGE_MS)) ? null : 'page'
  }

  /** One after another: a new connection string takes back the one before it. */
  private async takeMachines(): Promise<DockerFailure | null> {
    const { key, port, service, machines } = this.hub!
    const ask = <T>(name: string, body: object) => this.deps.ask<T>(urlOf(port), key, name, body)
    try {
      const listed = await ask<{ host: string | null; joinedAt: number | null; revokedAt: number | null }[]>('machines/list', {})
      const joined = listed.filter(({ joinedAt, revokedAt }) => joinedAt !== null && revokedAt === null).map(({ host }) => host)
      for (const machine of machines) {
        if (machine.host !== null && joined.includes(machine.host)) continue
        // The machine reaches the hub inside the Compose network, by its service's name.
        const { line } = await ask<{ line: string }>('machines/invite', { name: '', address: service })
        const heard = (output: string) => this.printed(output.replaceAll(line, '…'))
        const ran = await this.deps.run(['compose', 'run', '--rm', '-T', '--no-deps', machine.service, 'sh', '-c', JOIN], heard, { cwd: this.folder, input: `${line}\n` })
        if (ran.code !== 0) return failureOf(ran, 'join')
      }
      return null
    } catch (error) {
      this.printed(String(error))
      return 'join'
    }
  }
}

/** Why containers did not start. */
export const failureOfStart = (ran: Told): 'port' | 'docker' | 'start' => (PORT.test(ran.output) ? 'port' : troubleOf(ran.output) !== null ? 'docker' : 'start')

function failureOf({ output }: Told, usual: DockerFailure): DockerFailure {
  if (troubleOf(output) !== null) return 'docker'
  return usual === 'image' && OFFLINE.test(output) ? 'offline' : usual
}

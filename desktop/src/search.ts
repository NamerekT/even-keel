// The hubs this computer knows of (docs/desktop/search.md): the one installed here, those in Docker and the one its
// machine works for. Only this computer is looked at, never the network, and nothing is chosen for the person.
import { IMAGE, MACHINES_PORT, PAGE_PORT } from './compose.js'
import { PAGE_MS, troubleOf } from './docker.js'
import { sleep, type Installation } from './here.js'
import { startHub, type HubStartDeps, type HubStartFailure } from './hub-start.js'
import type { HubFailure, HubFound } from './hub.js'
import type { Told } from './run.js'

/** `here` — it answers on this computer, and nothing says who starts it; `docker` — by the container's name, `project` empty without Compose. */
export type HubSource = { kind: 'installed' | 'here' | 'machine' } | { kind: 'docker'; name: string; project: string }

export interface HubSeen {
  address: string
  source: HubSource
  /**
   * `asked` — it is known of, and its answer is still waited for; `starting` — its container runs since a moment ago, and
   * its page is waited for after the search too; `late` — that page never came, and the line stays where it stood until
   * the next search; `stopped` — its container is, and a press starts it.
   */
  state: 'answers' | 'asked' | 'starting' | 'late' | 'silent' | 'stopped'
}

export interface SearchView {
  looking: boolean
  /** The first seconds of a search, when nothing is shown yet. */
  waiting: boolean
  /** In the order they were found, so that none moves under the person's hand; a search again keeps their places. */
  hubs: readonly HubSeen[]
  /** Docker is on this computer, but could not be asked. */
  docker: 'stopped' | 'denied' | null
  /** The start of a stopped Docker by the person's press. */
  dockerStart: 'now' | 'failed' | null
  /** The hub this computer is a machine of; `null` — it is none. */
  machine: string | null
  /** An Even Keel is installed here, whether it answers or not. */
  installed: boolean
}

export interface SearchDeps extends HubStartDeps {
  installation(): Promise<Installation>
  /** Whether there is a `docker` to run. */
  docker(): Promise<boolean>
  run(args: string[], limitMs?: number): Promise<Told>
  find(address: string): Promise<HubFound>
  /** `true` — Docker is started, and answers. */
  startDocker(): Promise<boolean>
}

/** A page a container publishes on this computer. */
export interface Published {
  name: string
  /** The Compose project; empty — none. */
  project: string
  address: string
  running: boolean
  /** By Docker's clock; 0 — not known. */
  startedAt: number
  /** By the usual port of a page inside it; another one is a page only if it answers as one. */
  usual: boolean
}

/**
 * Only these fields: the environment of a container has its owner key. `Config.Image` is the image as it was asked for,
 * while `docker ps` shows a bare id once a newer image has taken the tag.
 */
const FORMAT = '{"name":{{json .Name}},"project":{{json (index .Config.Labels "com.docker.compose.project")}},"image":{{json .Config.Image}},"running":{{json .State.Running}},"startedAt":{{json .State.StartedAt}},"ports":{{json .NetworkSettings.Ports}},"bound":{{json .HostConfig.PortBindings}}}'

type Bindings = Record<string, { HostIp?: string; HostPort?: string }[] | null> | null

interface Container {
  name: string
  project: string
  image: string
  running: boolean
  startedAt: string
  ports: Bindings
  /** What a stopped one had, and will have again. */
  bound: Bindings
}

const isOurs = (image: string): boolean => image === IMAGE || image.startsWith(`${IMAGE}:`) || image.startsWith(`${IMAGE}@`)
const EVERYWHERE = ['', '0.0.0.0', '::', '127.0.0.1', '::1']

/** What the containers of our image publish, by a line of `FORMAT` for each container of any image. */
export function publishedBy(lines: string): Published[] {
  return lines.split('\n').flatMap((line) => {
    let container: Container
    try {
      container = JSON.parse(line) as Container
    } catch {
      return []
    }
    const { name, project, image, running, startedAt, ports, bound } = container
    if (!isOurs(image)) return []
    return Object.entries((running ? ports : bound) ?? {}).flatMap(([port, places]) => {
      const inside = Number(/^(\d+)\/tcp$/.exec(port)?.[1])
      const place = places?.[0]
      if (!inside || inside === MACHINES_PORT || !Number(place?.HostPort)) return []
      const ip = place?.HostIp ?? ''
      const host = EVERYWHERE.includes(ip) ? 'localhost' : ip.includes(':') ? `[${ip}]` : ip
      return [{ name: name.replace(/^\//, ''), project, address: `http://${host}:${place!.HostPort}`, running, startedAt: Date.parse(startedAt) || 0, usual: inside === PAGE_PORT }]
    })
  })
}

/** One hub under the names this computer has for itself. */
export function samePlace(a: string, b: string): boolean {
  const plain = (address: string) => address.toLowerCase().replace(/^(https?:\/\/)(?:127\.0\.0\.1|\[::1\])(?=:|\/|$)/, '$1localhost')
  return plain(a) === plain(b)
}

/** Which words tell most of where an address is from, the last one. */
const TELLING: HubSource['kind'][] = ['here', 'machine', 'installed', 'docker']

const NOTHING: SearchView = { looking: false, waiting: false, hubs: [], docker: null, dockerStart: null, machine: null, installed: false }

/** How long nothing is shown: not a flash, and not until the slowest place has answered. */
const WAIT = { least: 600, most: 3_000 }

type Answer = HubFailure | 'ok'
const isHub = (kind: Answer): boolean => kind === 'ok' || kind === 'refusedName'
/** The machine's hub may be anywhere: behind a sign-in of another site, or a certificate this computer does not trust. */
const isThere = (kind: Answer): boolean => isHub(kind) || kind === 'elsewhere' || kind === 'certificate'

/** Between two questions to a hub that is starting. */
const POLL_MS = 1_000

/** What a search says as it goes. */
interface Tell {
  /** An address asked; `known` — there is a hub there for sure, whatever it answers. */
  ask(address: string, known: HubSource | null): Promise<HubFound>
  found(hub: HubSeen): void
  /** The page of a container started just now, asked until it answers or `until` comes; the search does not wait for it. */
  waitFor(hub: HubSeen, until: number): void
  show(change: Partial<SearchView>): void
}

export class HubSearch {
  view: SearchView = NOTHING
  /** Counts the searches: an answer to an older one is late. */
  private turn = 0
  /** When Docker came up by the person's press: its containers start after that. */
  private dockerSince = 0

  constructor(
    private readonly deps: SearchDeps,
    private readonly changed: () => void,
    private readonly wait = WAIT,
  ) {}

  /**
   * Each hub is shown as soon as it is known. `again` — over the list there is: a line stays in its place, and goes only
   * when the search is over without it.
   */
  async look(again = false): Promise<void> {
    const turn = ++this.turn
    const show = (change: Partial<SearchView>) => {
      if (turn === this.turn) this.show(change)
    }
    const waited = new Map<string, HubSource>()
    const told: string[] = []
    const tell: Tell = {
      show,
      ask: async (address, known) => {
        if (known !== null) waited.set(address, known)
        const found = await this.deps.find(address)
        waited.delete(address)
        return found
      },
      found: (hub) => {
        if (turn !== this.turn) return
        show({ hubs: withHub(this.view.hubs, hub, told) })
        told.push(hub.address)
      },
      waitFor: (hub, until) => void this.awaitPage(hub, until, turn, tell.found),
    }
    this.show(again ? { looking: true, waiting: false } : { ...NOTHING, looking: true, waiting: true })
    const least = new Promise((done) => setTimeout(done, again ? 0 : this.wait.least))
    // What is known of is listed before it has answered: "nothing found" would not be true.
    const most = setTimeout(() => {
      const asked = [...waited].filter(([address]) => !this.view.hubs.some((hub) => samePlace(hub.address, address)))
      show({ waiting: false, hubs: [...this.view.hubs, ...asked.map(([address, source]): HubSeen => ({ address, source, state: 'asked' }))] })
    }, this.wait.most)
    await Promise.allSettled([this.lookHere(tell), this.lookInDocker(tell), least])
    clearTimeout(most)
    show({ looking: false, waiting: false, hubs: this.view.hubs.filter(({ address }) => told.some((each) => samePlace(each, address))) })
  }

  /** A stopped hub with its machines, or the wait for one that is starting; `null` — its page answers. */
  async start({ address, source, state }: HubSeen): Promise<HubStartFailure | null> {
    if (source.kind !== 'docker') return null
    if (state === 'starting') return (await this.answerBy(address, Date.now() + PAGE_MS)) === 'unreachable' ? { why: 'page' } : null
    const failure = await startHub(this.deps, source, address)
    if (failure?.why === 'docker') this.show({ docker: 'stopped', dockerStart: null })
    return failure
  }

  async startDocker(): Promise<void> {
    if (this.view.dockerStart === 'now') return
    this.show({ dockerStart: 'now' })
    if (!(await this.deps.startDocker())) return this.show({ dockerStart: 'failed' })
    this.dockerSince = Date.now()
    await this.look(true)
  }

  private async awaitPage(hub: HubSeen, until: number, turn: number, found: Tell['found']): Promise<void> {
    const kind = await this.answerBy(hub.address, until, () => turn === this.turn)
    if (turn !== this.turn) return
    if (isHub(kind)) return found({ ...hub, state: 'answers' })
    const isIt = ({ address, state }: HubSeen) => state === 'starting' && samePlace(address, hub.address)
    const { hubs } = this.view
    this.show({ hubs: kind === 'unreachable' ? hubs.map((each) => (isIt(each) ? { ...each, state: 'late' } : each)) : hubs.filter((each) => !isIt(each)) })
  }

  /** The first answer there, or `unreachable` once `until` has come. */
  private async answerBy(address: string, until: number, wanted: () => boolean = () => true): Promise<Answer> {
    for (;;) {
      const { kind } = await this.deps.find(address)
      if (kind !== 'unreachable' || Date.now() >= until || !wanted()) return kind
      await sleep(POLL_MS)
    }
  }

  private show(change: Partial<SearchView>): void {
    this.view = { ...this.view, ...change }
    this.changed()
  }

  private async lookHere({ ask, found, show }: Tell): Promise<void> {
    const { url, installed, machine } = await this.deps.installation()
    show({ installed: installed && machine === null, machine: machine === null ? null : machine.page === undefined ? machine.hub : new URL(machine.page).host })
    const page = async () => {
      // The process of a machine listens there too, for its sessions' hooks, and has no page: an answer is not yet a hub.
      const source: HubSource = { kind: installed && machine === null ? 'installed' : 'here' }
      const { kind } = await ask(url, source.kind === 'installed' ? source : null)
      if (isHub(kind)) found({ address: url, source, state: 'answers' })
      else if (source.kind === 'installed') found({ address: url, source, state: 'silent' })
    }
    const hubOfMachine = async () => {
      if (machine === null) return
      const address = machine.page ?? machine.hub
      const source: HubSource = { kind: 'machine' }
      const answer = await ask(address, source)
      found({ address: 'origin' in answer && isThere(answer.kind) ? answer.origin : address, source, state: isThere(answer.kind) ? 'answers' : 'silent' })
    }
    await Promise.all([page(), hubOfMachine()])
  }

  private async lookInDocker({ ask, found, show, waitFor }: Tell): Promise<void> {
    if (!(await this.deps.docker())) return show({ docker: null, dockerStart: null })
    const listed = await this.deps.run(['ps', '--all', '--quiet', '--no-trunc'])
    show({ docker: listed.code === 0 ? null : (troubleOf(listed.output) ?? 'stopped'), dockerStart: null })
    const ids = listed.stdout.split(/\s+/).filter((id) => id !== '')
    if (listed.code !== 0 || ids.length === 0) return
    // One removed meanwhile makes it fail and leaves the lines of the others.
    const { stdout } = await this.deps.run(['container', 'inspect', '--format', FORMAT, ...ids])
    const published = publishedBy(stdout).map(({ name, project, ...rest }) => ({ ...rest, source: { kind: 'docker', name, project } satisfies HubSource }))
    await Promise.all(
      published
        .filter(({ running }) => running)
        .map(async ({ source, address, usual, startedAt }) => {
          const { kind } = await ask(address, usual ? source : null)
          if (isHub(kind)) return found({ address, source, state: 'answers' })
          if (kind !== 'unreachable') return
          // The clock of Docker's virtual machine may be ahead of this one.
          const until = Math.max(Math.min(startedAt, Date.now()), this.dockerSince) + PAGE_MS
          const starting = Date.now() < until
          if (usual) found({ address, source, state: starting ? 'starting' : 'silent' })
          if (starting) waitFor({ address, source, state: 'starting' }, until)
        }),
    )
    // Known at once, but a leftover may have had the port a running one has now, and is not what is looked for.
    for (const { source, address, running, usual } of published) if (!running && usual) found({ address, source, state: 'stopped' })
  }
}

/**
 * One line for one address. A line of the search before (not in `told`) gives its place to what is found now; of two
 * sources of one search the more telling one stays, and one that answers before one that does not.
 */
function withHub(hubs: readonly HubSeen[], hub: HubSeen, told: readonly string[]): readonly HubSeen[] {
  const isTold = (address: string) => told.some((each) => samePlace(each, address))
  const same = hubs.findIndex(({ address }) => samePlace(address, hub.address))
  // There is one hub of the machine, and its address may have another scheme or port than before it answered.
  const at = same !== -1 || hub.source.kind !== 'machine' ? same : hubs.findIndex(({ address, source }) => source.kind === 'machine' && !isTold(address))
  if (at === -1) return [...hubs, hub]
  const held = hubs[at]!
  if (!isTold(held.address)) return hubs.with(at, hub)
  const [was, is] = [held.state === 'answers', hub.state === 'answers']
  const better = was === is ? TELLING.indexOf(hub.source.kind) > TELLING.indexOf(held.source.kind) : is
  return better ? hubs.with(at, hub) : hubs
}

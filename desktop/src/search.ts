// The hubs this computer knows of (docs/desktop/search.md): the one installed here, those in Docker and the one its
// machine works for. Only this computer is looked at, never the network, and nothing is chosen for the person.
import { IMAGE, MACHINES_PORT, PAGE_PORT } from './compose.js'
import { troubleOf } from './docker.js'
import type { Installation } from './here.js'
import type { HubFailure, HubFound } from './hub.js'
import type { Told } from './run.js'

/** `here` — it answers on this computer, and nothing says who starts it; `docker` — by the container's name. */
export type HubSource = { kind: 'installed' | 'here' | 'machine' } | { kind: 'docker'; name: string }

export interface HubSeen {
  address: string
  source: HubSource
  /** It is known of, but does not answer. */
  silent: boolean
}

export interface SearchView {
  looking: boolean
  /** In the order they were found, so that none moves under the person's hand. */
  hubs: readonly HubSeen[]
  /** Docker is on this computer, but could not be asked. */
  docker: 'stopped' | 'denied' | null
}

export interface SearchDeps {
  installation(): Promise<Installation>
  /** Whether there is a `docker` to run. */
  docker(): Promise<boolean>
  run(args: string[]): Promise<Told>
  find(address: string): Promise<HubFound>
}

/** A page a container publishes on this computer. */
export interface Published {
  name: string
  address: string
  running: boolean
  /** By the usual port of a page inside it; another one is a page only if it answers as one. */
  usual: boolean
}

/**
 * Only these fields: the environment of a container has its owner key. `Config.Image` is the image as it was asked for,
 * while `docker ps` shows a bare id once a newer image has taken the tag.
 */
const FORMAT = '{"name":{{json .Name}},"image":{{json .Config.Image}},"running":{{json .State.Running}},"ports":{{json .NetworkSettings.Ports}},"bound":{{json .HostConfig.PortBindings}}}'

type Bindings = Record<string, { HostIp?: string; HostPort?: string }[] | null> | null

interface Container {
  name: string
  image: string
  running: boolean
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
    const { name, image, running, ports, bound } = container
    if (!isOurs(image)) return []
    return Object.entries((running ? ports : bound) ?? {}).flatMap(([port, places]) => {
      const inside = Number(/^(\d+)\/tcp$/.exec(port)?.[1])
      const place = places?.[0]
      if (!inside || inside === MACHINES_PORT || !Number(place?.HostPort)) return []
      const ip = place?.HostIp ?? ''
      const host = EVERYWHERE.includes(ip) ? 'localhost' : ip.includes(':') ? `[${ip}]` : ip
      return [{ name: name.replace(/^\//, ''), address: `http://${host}:${place!.HostPort}`, running, usual: inside === PAGE_PORT }]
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

const NOTHING: SearchView = { looking: false, hubs: [], docker: null }

type Answer = HubFailure | 'ok'
const isHub = (kind: Answer): boolean => kind === 'ok' || kind === 'refusedName'
/** The machine's hub may be anywhere: behind a sign-in of another site, or a certificate this computer does not trust. */
const isThere = (kind: Answer): boolean => isHub(kind) || kind === 'elsewhere' || kind === 'certificate'

export class HubSearch {
  view: SearchView = NOTHING
  /** Counts the searches: an answer to an older one is late. */
  private turn = 0

  constructor(
    private readonly deps: SearchDeps,
    private readonly changed: () => void,
  ) {}

  /** Looks anew; each hub is shown as soon as it is known. */
  async look(): Promise<void> {
    const turn = ++this.turn
    const show = (change: Partial<SearchView>) => {
      if (turn !== this.turn) return
      this.view = { ...this.view, ...change }
      this.changed()
    }
    const add = (hub: HubSeen) => show({ hubs: withHub(this.view.hubs, hub) })
    this.view = NOTHING
    show({ looking: true })
    await Promise.allSettled([this.lookHere(add), this.lookInDocker(add, (docker) => show({ docker }))])
    show({ looking: false })
  }

  private async lookHere(add: (hub: HubSeen) => void): Promise<void> {
    const { url, installed, machine } = await this.deps.installation()
    const page = async () => {
      const { kind } = await this.deps.find(url)
      // The process of a machine listens there too, for its sessions' hooks, and has no page: an answer is not yet a hub.
      if (installed && machine === null) add({ address: url, source: { kind: 'installed' }, silent: !isHub(kind) })
      else if (isHub(kind)) add({ address: url, source: { kind: 'here' }, silent: false })
    }
    const hubOfMachine = async () => {
      if (machine === null) return
      const address = machine.page ?? machine.hub
      const found = await this.deps.find(address)
      add({ address: 'origin' in found && isThere(found.kind) ? found.origin : address, source: { kind: 'machine' }, silent: !isThere(found.kind) })
    }
    await Promise.all([page(), hubOfMachine()])
  }

  private async lookInDocker(add: (hub: HubSeen) => void, cannot: (why: 'stopped' | 'denied') => void): Promise<void> {
    if (!(await this.deps.docker())) return
    const listed = await this.deps.run(['ps', '--all', '--quiet', '--no-trunc'])
    if (listed.code !== 0) return cannot(troubleOf(listed.output) ?? 'stopped')
    const ids = listed.stdout.split(/\s+/).filter((id) => id !== '')
    if (ids.length === 0) return
    // One removed meanwhile makes it fail and leaves the lines of the others.
    const { stdout } = await this.deps.run(['container', 'inspect', '--format', FORMAT, ...ids])
    const published = publishedBy(stdout)
    await Promise.all(
      published
        .filter(({ running }) => running)
        .map(async ({ name, address, usual }) => {
          const { kind } = await this.deps.find(address)
          if (isHub(kind)) add({ address, source: { kind: 'docker', name }, silent: false })
          else if (kind === 'unreachable' && usual) add({ address, source: { kind: 'docker', name }, silent: true })
        }),
    )
    // Known at once, but a leftover may have had the port a running one has now, and is not what is looked for.
    for (const { name, address, running, usual } of published) if (!running && usual) add({ address, source: { kind: 'docker', name }, silent: true })
  }
}

/** One line for one address: of two sources the more telling one, and one that answers before one that does not. */
function withHub(hubs: readonly HubSeen[], hub: HubSeen): readonly HubSeen[] {
  const at = hubs.findIndex(({ address }) => samePlace(address, hub.address))
  if (at === -1) return [...hubs, hub]
  const held = hubs[at]!
  const better = held.silent === hub.silent ? TELLING.indexOf(hub.source.kind) > TELLING.indexOf(held.source.kind) : held.silent
  return better ? hubs.with(at, hub) : hubs
}

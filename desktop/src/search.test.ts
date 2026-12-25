import { afterEach, describe, expect, it, vi } from 'vitest'
import type { Installation } from './here.js'
import type { HubFound } from './hub.js'
import type { Told } from './run.js'
import { HubSearch, publishedBy, samePlace, type SearchView } from './search.js'

const IMAGE = 'ghcr.io/namerekt/even-keel'
const NONE: Installation = { url: 'http://127.0.0.1:4747', installed: false, start: null, machine: null }
const NOW = Date.parse('2026-01-01T12:00:00Z')

afterEach(() => void vi.useRealTimers())

const at = (port: number, ip = '127.0.0.1') => [{ HostIp: ip, HostPort: String(port) }]
const container = (name: string, page: number, over: Record<string, unknown> = {}) =>
  JSON.stringify({ name: `/${name}`, project: '', image: `${IMAGE}:latest`, running: true, ports: { '4747/tcp': at(page), '4749/tcp': at(page + 2) }, bound: {}, ...over })
const stopped = (name: string, page: number) => container(name, page, { running: false, ports: {}, bound: { '4747/tcp': at(page) } })

interface World {
  installation?: Partial<Installation>
  /** The lines of the containers; `null` — no Docker on the computer. */
  containers?: string[] | null
  /** What `docker ps` says instead of an answer. */
  trouble?: string
  /** What is at an address; nothing else answers. */
  answers?: Record<string, HubFound['kind']>
  /** Addresses whose answer comes only by `release`. */
  slow?: string[]
  dockerStarts?: boolean
}

/** `world` is read at every question, so a test may change it between two searches. */
function computer(world: World, most = 60_000) {
  const views: SearchView[] = []
  const held: (() => void)[] = []
  const commands: string[][] = []
  const asked: string[] = []
  const told = (code: number, text: string): Told => ({ code, output: text, stdout: code === 0 ? text : '' })
  const search: HubSearch = new HubSearch(
    {
      installation: async () => ({ ...NONE, ...world.installation }),
      docker: async () => (world.containers ?? null) !== null,
      run: async (args) => {
        commands.push(args)
        if (world.trouble !== undefined) return told(1, world.trouble)
        const containers = world.containers!
        return args[0] === 'ps' ? told(0, containers.map((_, index) => `id${index}\n`).join('')) : told(0, containers.join('\n'))
      },
      find: async (address) => {
        asked.push(address)
        if (world.slow?.includes(address)) await new Promise<void>((done) => held.push(done))
        const kind = world.answers?.[address] ?? 'unreachable'
        const origin = address.includes('://') ? address : `https://${address}`
        return (kind === 'badAddress' ? { kind } : { kind, origin, url: `${origin}/` }) as HubFound
      },
      answers: async (address) => world.answers?.[address] === 'ok',
      startDocker: async () => {
        if (world.dockerStarts !== true) return false
        delete world.trouble
        return true
      },
    },
    () => views.push(search.view),
    { least: 0, most },
  )
  const list = () => search.view.hubs.map(({ address, source, state }) => [address, source.kind === 'docker' ? source.name : source.kind, state])
  const hubs = async () => {
    await search.look()
    return list()
  }
  const release = () => held.splice(0).forEach((done) => done())
  return { search, hubs, list, views, commands, asked, release }
}

describe('publishedBy', () => {
  it('takes the page of our containers alone, by any tag or digest', () => {
    const lines = [container('one', 4747), container('two', 4757, { image: `${IMAGE}@sha256:ab` }), container('fork', 4767, { image: `${IMAGE}-fork` }), container('db', 4777, { image: 'postgres:18' }), '', 'not json']
    expect(publishedBy(lines.join('\n')).map(({ name, address }) => [name, address])).toEqual([['one', 'http://localhost:4747'], ['two', 'http://localhost:4757']])
  })

  it('names the address the port is published on', () => {
    const address = (ip: string) => publishedBy(container('one', 1, { ports: { '4747/tcp': at(5000, ip) } }))[0]?.address
    for (const ip of ['', '0.0.0.0', '::', '127.0.0.1']) expect(address(ip), ip).toBe('http://localhost:5000')
    expect(address('192.0.2.7')).toBe('http://192.0.2.7:5000')
    expect(address('2001:db8::1')).toBe('http://[2001:db8::1]:5000')
  })

  it('has a stopped one by the ports it was given, and none that publishes no page', () => {
    expect(publishedBy(stopped('one', 4757))).toMatchObject([{name: 'one', project: '', address: 'http://localhost:4757', running: false, usual: true }])
    for (const ports of [{}, null, { '4747/tcp': null }, { '4749/tcp': at(4749) }, { '4747/udp': at(4747) }]) expect(publishedBy(container('machine', 1, { ports }))).toEqual([])
  })
})

it('knows one place under the names of this computer', () => {
  expect(samePlace('http://127.0.0.1:4747', 'http://localhost:4747')).toBe(true)
  expect(samePlace('http://[::1]:4747', 'http://localhost:4747')).toBe(true)
  expect(samePlace('http://localhost:4747', 'http://localhost:4757')).toBe(false)
  expect(samePlace('http://127.0.0.10:4747', 'http://localhost:4747')).toBe(false)
})

describe('HubSearch', () => {
  it('shows two hubs in Docker and the hub of the machine, whose own process is none', async () => {
    const { hubs } = computer({
      installation: { installed: true, machine: { hub: 'box.example.com', page: 'https://hub.example.com' } },
      containers: [container('one', 4757), container('two', 4767)],
      answers: { 'http://127.0.0.1:4747': 'notEvenKeel', 'https://hub.example.com': 'ok', 'http://localhost:4757': 'ok', 'http://localhost:4767': 'refusedName' },
    })
    expect((await hubs()).sort()).toEqual([
      ['http://localhost:4757', 'one', 'answers'],
      ['http://localhost:4767', 'two', 'answers'],
      ['https://hub.example.com', 'machine', 'answers'],
    ])
  })

  it('has the installed hub whether it answers or not, and one started by hand only by its answer', async () => {
    const url = 'http://127.0.0.1:5000'
    expect(await computer({ installation: { url, installed: true }, answers: { [url]: 'ok' } }).hubs()).toEqual([[url, 'installed', 'answers']])
    expect(await computer({ installation: { url, installed: true } }).hubs()).toEqual([[url, 'installed', 'silent']])
    // Another program took its port.
    expect(await computer({ installation: { url, installed: true }, answers: { [url]: 'notEvenKeel' } }).hubs()).toEqual([[url, 'installed', 'silent']])
    expect(await computer({ answers: { 'http://127.0.0.1:4747': 'ok' } }).hubs()).toEqual([['http://127.0.0.1:4747', 'here', 'answers']])
    for (const kind of ['notEvenKeel', 'elsewhere', 'unreachable'] as const) expect(await computer({ answers: { 'http://127.0.0.1:4747': kind } }).hubs()).toEqual([])
  })

  it("tries the machine's hub by its name when the hub told no page, and keeps one that does not answer", async () => {
    const machine = { hub: 'box.example.com' }
    expect(await computer({ installation: { machine }, answers: { 'box.example.com': 'ok' } }).hubs()).toEqual([['https://box.example.com', 'machine', 'answers']])
    expect(await computer({ installation: { machine } }).hubs()).toEqual([['box.example.com', 'machine', 'silent']])
    for (const kind of ['elsewhere', 'certificate'] as const) expect(await computer({ installation: { machine }, answers: { 'box.example.com': kind } }).hubs()).toEqual([['https://box.example.com', 'machine', 'answers']])
  })

  it('marks a hub in Docker that is stopped or does not answer yet, and asks a stopped one nothing', async () => {
    const { hubs, asked } = computer({ containers: [stopped('one', 4757), container('two', 4767)] })
    expect((await hubs()).sort()).toEqual([['http://localhost:4757', 'one', 'stopped'], ['http://localhost:4767', 'two', 'silent']])
    expect(asked).not.toContain('http://localhost:4757')
  })

  it('puts the stopped containers after the running ones, and names an address of both by the running one', async () => {
    const { hubs } = computer({ containers: [stopped('old', 4757), stopped('off', 4767), container('new', 4757), container('two', 4777)], answers: { 'http://localhost:4777': 'ok' } })
    expect((await hubs()).map(([, name]) => name)).toEqual(['new', 'two', 'off'])
  })

  it('leaves out what a container publishes without being a hub', async () => {
    const other = container('two', 1, { ports: { '9000/tcp': at(9000), '5000/tcp': at(5000) } })
    const { hubs } = computer({ containers: [container('machine', 4757), other], answers: { 'http://localhost:4757': 'notEvenKeel', 'http://localhost:5000': 'ok' } })
    expect(await hubs()).toEqual([['http://localhost:5000', 'two', 'answers']])
  })

  it('has one line for one address, by the source that says most', async () => {
    const answers = { 'http://127.0.0.1:4747': 'ok', 'http://localhost:4747': 'ok' } as const
    expect((await computer({ containers: [container('one', 4747)], answers }).hubs()).map(([, source]) => source)).toEqual(['one'])
    // A stopped container that had the port of the hub that answers there now.
    expect((await computer({ installation: { installed: true }, containers: [stopped('one', 4747)], answers }).hubs()).map(([, ...rest]) => rest)).toEqual([['installed', 'answers']])
  })

  it('says that Docker could not be asked, and finds the rest', async () => {
    const answers = { 'http://127.0.0.1:4747': 'ok' } as const
    const world = (trouble: string) => computer({ containers: [], trouble, answers })
    const { hubs, search } = world('failed to connect to the docker API at npipe:////./pipe/docker_engine')
    expect(await hubs()).toHaveLength(1)
    expect(search.view.docker).toBe('stopped')
    const denied = world('permission denied while trying to connect to the docker API')
    await denied.hubs()
    expect(denied.search.view.docker).toBe('denied')
    const without = computer({ answers })
    await without.hubs()
    expect(without.search.view.docker).toBeNull()
    expect(without.commands).toEqual([])
  })

  it('asks Docker for no environment of a container: the owner key is in it', async () => {
    const { hubs, commands } = computer({ containers: [container('one', 4757)] })
    await hubs()
    expect(commands.map(([first]) => first)).toEqual(['ps', 'container'])
    expect(commands[1]!.join(' ')).toContain('--format')
    expect(commands[1]!.join(' ')).not.toMatch(/\.Config\.Env|json \.Config\}|json \.\}/)
  })

  it('shows what is found while a slower place still says nothing', async () => {
    const { views, hubs } = computer({ containers: [container('one', 4757)], answers: { 'http://localhost:4757': 'ok' } })
    await hubs()
    expect(views[0]).toMatchObject({ looking: true, waiting: true, hubs: [], docker: null })
    expect(views.some(({ looking, hubs: seen }) => looking && seen.length === 1)).toBe(true)
    expect(views.at(-1)?.looking).toBe(false)
  })

  it('drops the late answers of a search before the last one', async () => {
    const [old, now] = ['http://127.0.0.1:1', 'http://127.0.0.1:2']
    const world: World = { installation: { url: old }, slow: [old], answers: { [old]: 'ok', [now]: 'ok' } }
    const { search, release, list, asked } = computer(world)
    const first = search.look()
    await expect.poll(() => asked).toContain(old)
    world.installation = { url: now }
    await search.look()
    release()
    await first
    expect(search.view.looking).toBe(false)
    expect(list()).toEqual([[now, 'here', 'answers']])
  })

  it('ends even when a place cannot be read', async () => {
    const no = async () => Promise.reject(new Error('no'))
    const search = new HubSearch({ installation: no, docker: no, run: async () => ({ code: 0, output: '', stdout: '' }), find: async () => ({ kind: 'badAddress' }), answers: async () => false, startDocker: async () => false }, () => {}, { least: 0, most: 60_000 })
    await search.look()
    expect(search.view).toMatchObject({ looking: false, waiting: false })
  })

  it('says what this computer has for the choice of a new one', async () => {
    const seen = async (installation: Partial<Installation>) => {
      const { search } = computer({ installation })
      await search.look()
      return [search.view.machine, search.view.installed]
    }
    expect(await seen({})).toEqual([null, false])
    expect(await seen({ installed: true })).toEqual([null, true])
    expect(await seen({ installed: true, machine: { hub: 'box.example.com' } })).toEqual(['box.example.com', false])
    expect(await seen({ machine: { hub: 'box.example.com', page: 'https://hub.example.com:8443' } })).toEqual(['hub.example.com:8443', false])
  })
})

describe('a place slow to answer', () => {
  const page = 'https://hub.example.com'

  it('is listed as asked once the first wait is over, and takes its answer in its place', async () => {
    const { search, release, list } = computer({ installation: { machine: { hub: 'box.example.com', page } }, containers: [container('one', 4757)], answers: { [page]: 'ok', 'http://localhost:4757': 'ok' }, slow: [page] }, 20)
    const over = search.look()
    await expect.poll(() => search.view.waiting).toBe(false)
    expect(search.view.looking).toBe(true)
    expect(list()).toEqual([['http://localhost:4757', 'one', 'answers'], [page, 'machine', 'asked']])
    release()
    await over
    expect(list()).toEqual([['http://localhost:4757', 'one', 'answers'], [page, 'machine', 'answers']])
  })

  it('is not listed when nothing says that a hub is there', async () => {
    const { search, release, list } = computer({ slow: [NONE.url] }, 20)
    const over = search.look()
    await expect.poll(() => search.view.waiting).toBe(false)
    expect(list()).toEqual([])
    release()
    await over
    expect(list()).toEqual([])
  })
})

describe('a search again', () => {
  const [one, two, three] = ['http://localhost:4757', 'http://localhost:4767', 'http://localhost:4777']

  it('keeps every line in its place while it goes, and takes away what is gone at its end', async () => {
    const world: World = { containers: [container('one', 4757), container('two', 4767)], answers: { [one]: 'ok', [two]: 'ok' } }
    const { search, hubs, views, list } = computer(world)
    const before = await hubs()
    world.containers = [container('three', 4777), stopped('two', 4767)]
    world.answers = { [three]: 'ok' }
    const from = views.length
    await search.look(true)
    const seen = views.slice(from)
    expect(seen.every(({ waiting }) => !waiting)).toBe(true)
    expect(seen[0]!.hubs).toHaveLength(before.length)
    // The first two lines stood still until the end.
    expect(seen.slice(0, -1).every(({ hubs: lines }) => lines[0]!.address === one && lines[1]!.address === two)).toBe(true)
    expect(list()).toEqual([[two, 'two', 'stopped'], [three, 'three', 'answers']])
  })

  it('holds the line of the machine under another scheme or port than before', async () => {
    const world: World = { installation: { machine: { hub: 'box.example.com' } }, containers: [container('one', 4757)], answers: { 'box.example.com': 'ok', [one]: 'ok' } }
    const { search, hubs, list } = computer(world)
    const places = (lines: (string | undefined)[][]) => lines.map(([, source]) => source)
    const before = places(await hubs())
    delete world.answers!['box.example.com']
    await search.look(true)
    expect(places(list())).toEqual(before)
    expect(list().find(([, source]) => source === 'machine')).toEqual(['box.example.com', 'machine', 'silent'])
  })
})

describe('a container started just now', () => {
  const [one, two] = ['http://localhost:4757', 'http://localhost:4767']
  const begun = (name: string, page: number, secondsAgo: number, over: Record<string, unknown> = {}) =>
    container(name, page, { startedAt: new Date(NOW - secondsAgo * 1000).toISOString().replace('Z', '123456Z'), ...over })

  /** The search is over, and nothing of the time has passed. */
  async function searched(world: World) {
    vi.useFakeTimers({ now: NOW })
    const all = computer(world)
    const over = all.hubs()
    await vi.advanceTimersByTimeAsync(0)
    await over
    return all
  }

  it('is shown as starting, and answers in its place by itself, once the search is over', async () => {
    const world: World = { containers: [begun('one', 4757, 5), begun('two', 4767, 5)], answers: { [two]: 'ok' } }
    const { search, list } = await searched(world)
    expect(search.view.looking).toBe(false)
    const places = list().map(([address]) => address)
    expect(list().find(([address]) => address === one)).toEqual([one, 'one', 'starting'])
    world.answers![one] = 'ok'
    await vi.advanceTimersByTimeAsync(1_000)
    expect(list()).toEqual(places.map((address) => [address, address === one ? 'one' : 'two', 'answers']))
  })

  it('is late once it has been up for the 90 s of a start, and asked no more', async () => {
    const { list, asked } = await searched({ containers: [begun('one', 4757, 60)] })
    await vi.advanceTimersByTimeAsync(28_000)
    expect(list()).toEqual([[one, 'one', 'starting']])
    await vi.advanceTimersByTimeAsync(3_000)
    expect(list()).toEqual([[one, 'one', 'late']])
    const { length } = asked
    await vi.advanceTimersByTimeAsync(60_000)
    expect(asked).toHaveLength(length)
  })

  it('does not answer at once when it is up for longer, or when nobody knows how long', async () => {
    expect((await searched({ containers: [begun('one', 4757, 91), container('two', 4767, { startedAt: '' })] })).list().map(([, , state]) => state)).toEqual(['silent', 'silent'])
  })

  it('goes from the list when its answer is of no hub', async () => {
    const world: World = { containers: [begun('one', 4757, 5)] }
    const { list } = await searched(world)
    world.answers = { [one]: 'notEvenKeel' }
    await vi.advanceTimersByTimeAsync(1_000)
    expect(list()).toEqual([])
  })

  it('is listed only by its answer when its port is not the usual one of a page', async () => {
    const world: World = { containers: [begun('one', 1, 5, { ports: { '5000/tcp': at(4757) } })] }
    const { list } = await searched(world)
    expect(list()).toEqual([])
    world.answers = { [one]: 'ok' }
    await vi.advanceTimersByTimeAsync(1_000)
    expect(list()).toEqual([[one, 'one', 'answers']])
  })

  it('is only waited for by a press, with nothing started', async () => {
    const world: World = { containers: [begun('one', 4757, 5)] }
    const { search, commands } = await searched(world)
    const { length } = commands
    const ended = vi.fn<(failure: unknown) => void>()
    void search.start(search.view.hubs[0]!).then(ended)
    await vi.advanceTimersByTimeAsync(5_000)
    expect(ended).not.toHaveBeenCalled()
    world.answers = { [one]: 'refusedName' }
    await vi.advanceTimersByTimeAsync(1_000)
    expect(ended).toHaveBeenCalledWith(null)
    expect(commands).toHaveLength(length)
  })

  it('has the word about its page when a press has waited in vain', async () => {
    const { search } = await searched({ containers: [begun('one', 4757, 5)] })
    const over = search.start(search.view.hubs[0]!)
    await vi.advanceTimersByTimeAsync(92_000)
    expect(await over).toEqual({ why: 'page' })
  })
})

describe('Docker started from the list', () => {
  const trouble = 'failed to connect to the docker API at npipe:////./pipe/docker_engine'

  it('looks again by itself once Docker is there', async () => {
    const { search, hubs, list } = computer({ containers: [container('one', 4757)], trouble, answers: { 'http://localhost:4757': 'ok' }, dockerStarts: true })
    expect(await hubs()).toEqual([])
    await search.startDocker()
    expect(search.view).toMatchObject({ docker: null, dockerStart: null })
    expect(list()).toEqual([['http://localhost:4757', 'one', 'answers']])
  })

  it('waits for its hubs from that moment, whatever clock Docker has, and a search again goes on with the same wait', async () => {
    const world: World = { containers: [container('one', 4757)], trouble, dockerStarts: true }
    const { search, hubs, list } = computer(world)
    vi.useFakeTimers({ now: NOW })
    const settled = async (over: Promise<unknown>) => {
      await vi.advanceTimersByTimeAsync(0)
      await over
    }
    await settled(hubs())
    await settled(search.startDocker())
    expect(list()).toEqual([['http://localhost:4757', 'one', 'starting']])
    await vi.advanceTimersByTimeAsync(80_000)
    await settled(search.look(true))
    expect(list()).toEqual([['http://localhost:4757', 'one', 'starting']])
    await vi.advanceTimersByTimeAsync(12_000)
    expect(list()).toEqual([['http://localhost:4757', 'one', 'late']])
  })

  it('says that it did not start, until a search finds it there', async () => {
    const world: World = { containers: [], trouble }
    const { search } = computer(world)
    await search.look()
    await search.startDocker()
    expect(search.view).toMatchObject({ docker: 'stopped', dockerStart: 'failed' })
    delete world.trouble
    await search.look(true)
    expect(search.view).toMatchObject({ docker: null, dockerStart: null })
  })

  it('has the word about Docker when a stopped hub could not be started for it', async () => {
    const world: World = { containers: [stopped('one', 4757)] }
    const { search } = computer(world)
    await search.look()
    world.trouble = trouble
    expect(await search.start(search.view.hubs[0]!)).toEqual({ why: 'docker' })
    expect(search.view.docker).toBe('stopped')
  })
})

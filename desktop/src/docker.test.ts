import { describe, expect, it } from 'vitest'
import { DockerSetup, troubleOf, type DockerDeps, type DockerView } from './docker.js'
import type { Told } from './run.js'

const HOME = 'C:\\Users\\john\\even-keel-docker'
const KEY = 'k'.repeat(64)
const LINE = 'ekm1.secret-string'
const HUB = { image: 'ghcr.io/namerekt/even-keel:latest', hostname: 'even-keel', environment: { EVEN_KEEL_TOKEN: KEY }, ports: [{ target: 4747, published: '4747' }] }
const machine = (host: string) => ({ image: HUB.image, hostname: host, environment: { EVEN_KEEL_MACHINE: '1' } })
const HERE = { services: { 'even-keel': HUB, machine: machine('even-keel-machine'), 'machine-2': machine('even-keel-machine-2') } }
const TEMPLATE = `services:
  even-keel:
    ports:
      - "127.0.0.1:4747:4747"
      - "\${EVEN_KEEL_MACHINES_PUBLISH:-127.0.0.1}:4749:4749"

  machine:
    hostname: even-keel-machine
    volumes:
      - machine-home:/home/node

volumes:
  home:
  machine-home:
`

interface World {
  docker?: boolean
  /** What a command whose line has the key ends with, one a call; the last one stays. */
  told?: Record<string, Partial<Told>[]>
  /** The files of each folder. */
  files?: Record<string, string[]>
  taken?: number[]
  /** Hosts of the machines the hub has already. */
  joined?: string[]
  /** What Compose reads in the folder once it is there. */
  config?: object
  fetched?: string | null
}

function docker({ docker: there = true, told = {}, files = {}, taken = [], joined = [], config = HERE, fetched = TEMPLATE }: World = {}) {
  const commands: string[] = []
  const inputs: string[] = []
  const written: Record<string, string> = {}
  const calls: string[] = []
  const urls: string[] = []
  const deps: DockerDeps = {
    folder: HOME,
    there: async () => there,
    run: async (args, heard, { input } = {}) => {
      const line = args.join(' ')
      commands.push(line)
      if (input !== undefined) inputs.push(input)
      const key = Object.keys(told).find((each) => line.includes(each))
      const usual = line.startsWith('version') ? 'linux\n' : line.includes('config') ? JSON.stringify(config) : line.includes('package.json') ? '{"version":"0.4.4"}' : ''
      const answer = { code: 0, stdout: usual, output: usual, ...(key === undefined ? {} : told[key]!.length > 1 ? told[key]!.shift() : told[key]![0]) }
      heard?.(answer.output)
      return answer
    },
    lost: async () => false,
    list: (folder) => [...(files[folder] ?? []), ...Object.keys(written).map((path) => path.split('\\').at(-1)!)],
    taken: async (port) => taken.includes(port),
    key: () => KEY,
    fetch: async (url) => {
      urls.push(url)
      return fetched
    },
    write: (folder, made) => {
      for (const [name, text] of Object.entries(made)) written[`${folder}\\${name}`] = text
    },
    answers: async () => true,
    ask: async <T>(_url: string, key: string, name: string, body: object) => {
      expect(key).toBe(KEY)
      calls.push(`${name} ${JSON.stringify(body)}`)
      return (name === 'machines/list' ? joined.map((host) => ({ host, joinedAt: 1, revokedAt: null })) : { line: LINE }) as T
    },
    signIn: async (url, key) => void calls.push(`signIn ${url} ${key === KEY}`),
  }
  const views: DockerView[] = []
  const setup = new DockerSetup(deps, () => views.push(setup.view))
  return { setup, commands, inputs, written, calls, urls, views }
}

describe('troubleOf', () => {
  it('tells a Docker that is not running from one that does not let the user in', () => {
    expect(troubleOf('failed to connect to the docker API at npipe:////./pipe/dockerDesktopLinuxEngine; check if the path is correct and if the daemon is running')).toBe('stopped')
    expect(troubleOf('Cannot connect to the Docker daemon at unix:///var/run/docker.sock. Is the docker daemon running?')).toBe('stopped')
    expect(troubleOf('permission denied while trying to connect to the docker API at npipe:////./pipe/docker_engine')).toBe('denied')
    expect(troubleOf('Error response from daemon: Get "https://ghcr.io/v2/": denied: denied')).toBeNull()
  })
})

describe('DockerSetup', () => {
  it('says what is wrong with Docker, each its own, and offers the choice once it is right', async () => {
    const none = docker({ docker: false })
    await none.setup.begin()
    expect(none.setup.view).toEqual({ at: 'docker', why: 'none' })
    expect(none.commands).toEqual([])

    const { setup } = docker({ told: { version: [{ code: 1, output: 'Is the docker daemon running?' }, { code: null, output: '' }, { code: 1, output: 'permission denied while trying to connect to the docker API' }, { stdout: 'windows\n' }, { stdout: 'linux\n' }] } })
    const seen = []
    for (let step = 0; step < 5; step++) {
      await setup.begin()
      seen.push(setup.view.at === 'docker' ? setup.view.why : setup.view.at)
    }
    expect(seen).toEqual(['stopped', 'stopped', 'denied', 'windows', 'options'])
  })

  it('starts with the hub alone and one machine once machines are chosen', async () => {
    const { setup } = docker()
    await setup.begin()
    expect(setup.view).toEqual({ at: 'options', machines: 0, folder: HOME, ports: { page: 4747, machines: 4749 } })
    setup.choose(1)
    for (let step = 0; step < 9; step++) setup.more(1)
    expect(setup.view).toMatchObject({ machines: 5 })
    for (let step = 0; step < 9; step++) setup.more(-1)
    expect(setup.view).toMatchObject({ machines: 1 })
  })

  it('offers free ports beside the taken ones', async () => {
    const { setup, written } = docker({ taken: [4747, 4749, 4757] })
    await setup.begin()
    expect(setup.view).toMatchObject({ ports: { page: 4767, machines: 4759 } })
    await setup.install()
    expect(written[`${HOME}\\compose.yaml`]).toContain('"127.0.0.1:4767:4747"')
  })

  it('writes the files of the image it has got, starts them and lets every machine in', async () => {
    const { setup, commands, inputs, written, calls, urls } = docker()
    await setup.begin()
    setup.choose(1)
    setup.more(1)
    await setup.install()
    expect(urls).toEqual(['https://raw.githubusercontent.com/NamerekT/even-keel/v0.4.4/compose.hub-machine.yaml'])
    expect(written[`${HOME}\\.env`]).toContain(`\nCOMPOSE_PROJECT_NAME=even-keel-docker\n`)
    expect(written[`${HOME}\\.env`]).toContain(`\nEVEN_KEEL_TOKEN=${KEY}\n`)
    expect(commands.filter((line) => line.includes(' join '))).toHaveLength(2)
    expect(calls.filter((call) => call.startsWith('machines/invite'))).toEqual(Array(2).fill('machines/invite {"name":"","address":"even-keel"}'))
    expect(inputs).toEqual([`${LINE}\n`, `${LINE}\n`])
    expect(setup.view).toEqual({ at: 'done', url: 'http://localhost:4747', env: `${HOME}\\.env` })
  })

  it('shows no secret: neither on a command line nor in the output a person unfolds', async () => {
    const { setup, commands, views } = docker({ told: { ' join ': [{ output: `joined with ${LINE}` }] } })
    await setup.begin()
    setup.choose(1)
    await setup.install()
    for (const secret of [KEY, LINE]) {
      expect(commands.join('\n')).not.toContain(secret)
      expect(JSON.stringify(views)).not.toContain(secret)
    }
  })

  it('asks for a machine only of the hub alone what the hub needs', async () => {
    const { setup, calls, urls, views } = docker({ config: { services: { 'even-keel': HUB } } })
    await setup.begin()
    await setup.install()
    expect(urls[0]).toMatch(/\/compose\.yaml$/)
    expect(calls).toEqual([])
    expect(views.find((view) => view.at === 'steps')).toMatchObject({ steps: ['image', 'files', 'start'] })
  })

  it('signs in with the key when its page is opened', async () => {
    const { setup, calls } = docker()
    await setup.begin()
    await setup.install()
    expect(await setup.open()).toBe('http://localhost:4747')
    expect(calls.at(-1)).toBe('signIn http://localhost:4747 true')
  })

  it('writes over nothing: it asks, and starts what is there only after that', async () => {
    const { setup, commands, written, calls } = docker({ files: { [HOME]: ['compose.yaml', '.env'] }, joined: ['even-keel-machine'] })
    await setup.begin()
    expect(setup.view).toEqual({ at: 'existing', folder: HOME, hub: true })
    expect(commands.some((line) => line.includes(' up '))).toBe(false)
    await setup.startExisting()
    expect(written).toEqual({})
    // Only the machine the hub has not got yet: a setup broken off goes on from there.
    expect(calls.filter((call) => call.startsWith('machines/invite'))).toHaveLength(1)
    expect(commands.filter((line) => line.includes(' join '))[0]).toContain(' machine-2 ')
    expect(setup.view).toMatchObject({ at: 'done' })
  })

  it('offers only another folder where the files are of another program', async () => {
    const other = 'D:\\site'
    const { setup } = docker({ files: { [other]: ['docker-compose.yml'] }, config: { services: { web: { image: 'nginx' } } } })
    await setup.begin()
    await setup.putInto(other)
    expect(setup.view).toEqual({ at: 'existing', folder: other, hub: false })
    await setup.putInto(HOME)
    expect(setup.view).toMatchObject({ at: 'options', folder: HOME })
  })

  it('does not read a Compose file of a folder above for one with an .env alone', async () => {
    const { setup, commands } = docker({ files: { [HOME]: ['.env'] } })
    await setup.begin()
    expect(setup.view).toEqual({ at: 'existing', folder: HOME, hub: false })
    expect(commands.some((line) => line.includes('config'))).toBe(false)
  })

  it('keeps the chosen machines when the folder changes', async () => {
    const { setup } = docker()
    await setup.begin()
    setup.choose(1)
    setup.more(1)
    await setup.putInto('D:\\keel')
    expect(setup.view).toMatchObject({ machines: 2, folder: 'D:\\keel' })
  })

  it.each([
    ['pull', 'dial tcp: lookup ghcr.io: no such host', 'image', 'offline'],
    ['pull', 'short read: expected 37311183 bytes but got 9657536: unexpected EOF', 'image', 'offline'],
    ['pull', 'failed to copy: read tcp 172.17.0.2:50312->140.82.121.33:443: read: connection timed out', 'image', 'offline'],
    ['pull', 'failed to copy: http2: client connection lost', 'image', 'offline'],
    ['pull', 'failed to copy: httpReadSeeker: failed open: failed to do request: Get "https://ghcr.io/v2/x": EOF', 'image', 'offline'],
    ['pull', 'Get "https://ghcr.io/v2/": context deadline exceeded (Client.Timeout exceeded while awaiting headers)', 'image', 'offline'],
    ['pull', 'manifest unknown', 'image', 'image'],
    ['pull', 'failed to copy: write /var/lib/docker/ingest/data: no space left on device', 'image', 'image'],
    ['pull', 'failed to register layer: Error processing tar file(exit status 1): unexpected EOF', 'image', 'image'],
    // The stream from Docker to its own command was cut: Docker stopped, not the network.
    ['pull', 'unexpected EOF', 'image', 'image'],
    ['pull', 'failed to connect to the docker API', 'image', 'docker'],
    [' up ', 'Bind for 127.0.0.1:4747 failed: port is already allocated', 'start', 'port'],
    [' up ', 'ports are not available: exposing port TCP 127.0.0.1:4747', 'start', 'port'],
    [' up ', 'no space left on device', 'start', 'start'],
    [' join ', 'the hub was not reached', 'machines', 'join'],
  ])('names why "%s" failed with "%s" and goes on from that step', async (command, output, now, failure) => {
    const { setup, commands } = docker({ told: { [command]: [{ code: 1, output }, {}] } })
    await setup.begin()
    setup.choose(1)
    await setup.install()
    expect(setup.view).toMatchObject({ at: 'steps', now, failure, output })
    const before = commands.length
    await setup.retry()
    expect(setup.view).toMatchObject({ at: 'done' })
    expect(commands.slice(before).some((line) => line.startsWith('pull'))).toBe(now === 'image')
  })

  it('writes nothing when our files did not come', async () => {
    const { setup, written } = docker({ fetched: null })
    await setup.begin()
    await setup.install()
    expect(setup.view).toMatchObject({ at: 'steps', now: 'files', failure: 'files' })
    expect(written).toEqual({})
  })

  it('takes a name no other container or volume has', async () => {
    const { setup, written } = docker({ told: { 'ps -a': [{ stdout: 'even-keel-docker\n' }], 'volume ls': [{ stdout: 'even-keel-docker-2\n\n' }] } })
    await setup.begin()
    await setup.install()
    expect(written[`${HOME}\\.env`]).toContain('COMPOSE_PROJECT_NAME=even-keel-docker-3\n')
  })
})

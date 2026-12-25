import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import type { HubCheck } from './hub.js'
import { findNode, readHere, type HereDeps } from './here.js'

const HOME = 'C:\\Users\\john'
const DATA = 'C:\\Users\\john\\AppData\\Local\\even-keel'
const EXE = `${DATA}\\service\\EvenKeel.exe`
const RUN = `"${EXE}" "C:\\npm\\even-keel" "C:\\node\\node.exe" "${DATA}" --tray`

interface World {
  run?: string
  service?: string
  files?: Record<string, string>
  env?: NodeJS.ProcessEnv
  answer?: HubCheck['kind']
  open?: boolean
}

function computer({ run, service, files = {}, env = {}, answer = 'unreachable', open = false }: World) {
  const asked: string[] = []
  const deps: HereDeps = {
    env,
    platform: 'win32',
    home: HOME,
    registry: async (_key, name) => (name === 'EvenKeel' ? run : service) ?? null,
    exists: (path) => path in files,
    read: (path) => files[path] ?? null,
    ask: async (url) => {
      asked.push(url)
      return answer
    },
    taken: async () => open,
  }
  return { asked, here: () => readHere(deps) }
}

describe.runIf(process.platform === 'win32')('readHere', () => {
  it('finds nothing on a computer without Even Keel', async () => {
    const { here, asked } = computer({})
    expect(await here()).toEqual({ kind: 'none' })
    expect(asked).toEqual(['http://127.0.0.1:4747'])
  })

  it('finds the start at sign-in, its address and what starts it', async () => {
    const { here } = computer({ run: RUN, files: { [EXE]: '', [join(DATA, '.env')]: 'EVEN_KEEL_PORT=5000\n' } })
    expect(await here()).toEqual({ kind: 'hub', url: 'http://127.0.0.1:5000', start: [EXE, 'C:\\npm\\even-keel', 'C:\\node\\node.exe', DATA, '--start'] })
  })

  it('takes a start at sign-in whose program is gone for none', async () => {
    expect(await computer({ run: RUN }).here()).toEqual({ kind: 'none' })
  })

  it('finds the Windows service, which it cannot start', async () => {
    const service = '"C:\\ek\\service\\bin\\EvenKeelService.exe" "C:\\ek" "C:\\node\\node.exe"'
    expect(await computer({ service, files: { [join('C:\\ek', '.env')]: 'EVEN_KEEL_HOST=0.0.0.0' } }).here()).toEqual({ kind: 'hub', url: 'http://127.0.0.1:4747', start: null })
  })

  it('finds an Even Keel nobody installed as a service, by its answer', async () => {
    expect(await computer({ answer: 'ok' }).here()).toEqual({ kind: 'hub', url: 'http://127.0.0.1:4747', start: null })
    expect(await computer({ answer: 'refusedName' }).here()).toMatchObject({ kind: 'hub' })
  })

  it('finds a machine of a hub, installed or only its data left', async () => {
    const link = JSON.stringify({ hub: 'https://box.example.com:4749', machine: 'm1', root: 'C:\\work', joinedAt: 1 })
    const files = { [EXE]: '', [join(DATA, 'state', 'machine-link.json')]: link }
    expect(await computer({ run: RUN, files }).here()).toEqual({ kind: 'machine', hub: 'box.example.com' })
    expect(await computer({ files, env: { LOCALAPPDATA: 'C:\\Users\\john\\AppData\\Local' } }).here()).toEqual({ kind: 'machine', hub: 'box.example.com' })
  })

  it("has the page of the machine's hub when the hub told it, and nothing else in that place", async () => {
    const machine = (page: unknown) =>
      computer({ files: { [join(DATA, 'state', 'machine-link.json')]: JSON.stringify({ hub: 'https://box.example.com:4749', page }) }, env: { LOCALAPPDATA: 'C:\\Users\\john\\AppData\\Local' } }).here()
    expect(await machine('https://hub.example.ts.net:8443')).toEqual({ kind: 'machine', hub: 'box.example.com', page: 'https://hub.example.ts.net:8443' })
    for (const page of ['file:///C:/x', 'box', 5]) expect(await machine(page)).toEqual({ kind: 'machine', hub: 'box.example.com' })
  })

  it('sees another program on the port', async () => {
    expect(await computer({ answer: 'notEvenKeel', open: true }).here()).toEqual({ kind: 'taken', port: 4747 })
    // One that does not speak HTTP.
    expect(await computer({ open: true, env: { EVEN_KEEL_PORT: '5001' } }).here()).toEqual({ kind: 'taken', port: 5001 })
  })
})

describe.runIf(process.platform === 'win32')('findNode', () => {
  const npmOf = (folder: string) => join(folder, 'node_modules', 'npm', 'bin', 'npm-cli.js')
  const find = (versions: Record<string, string>, path: string, without: string[] = []) => {
    const files = new Set(Object.keys(versions).flatMap((folder) => [join(folder, 'node.exe'), ...(without.includes(folder) ? [] : [npmOf(folder)])]))
    return findNode({ env: { Path: path, ProgramFiles: 'C:\\Program Files' }, exists: (file) => files.has(file), version: async (file) => versions[file.slice(0, -'\\node.exe'.length)] ?? null })
  }
  const found = (folder: string) => ({ node: { path: join(folder, 'node.exe'), npm: npmOf(folder) }, old: null })

  it('takes the first new enough on PATH, past an older one', async () => {
    expect(await find({ 'C:\\nvm': '20.11.0', 'C:\\node': '26.1.0' }, 'C:\\nvm;C:\\Windows;C:\\node')).toEqual(found('C:\\node'))
  })

  it('looks where the installer of Node.js puts it, PATH or not', async () => {
    expect(await find({ 'C:\\Program Files\\nodejs': '24.0.0' }, 'C:\\Windows')).toEqual(found('C:\\Program Files\\nodejs'))
  })

  it('names the version of one too old', async () => {
    expect(await find({ 'C:\\node': '20.11.0' }, 'C:\\node')).toEqual({ node: null, old: '20.11.0' })
    expect(await find({}, 'C:\\Windows')).toEqual({ node: null, old: null })
  })

  it('passes by a node.exe without npm: a part of another program', async () => {
    expect(await find({ 'C:\\ide': '24.0.0' }, 'C:\\ide', ['C:\\ide'])).toEqual({ node: null, old: null })
  })
})

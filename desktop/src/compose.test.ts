import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { composeOf, hubIn, isComposeFile, projectNameOf, templateOf } from './compose.js'

const ROOT = join(import.meta.dirname, '..', '..')
const template = (machines: number) => readFileSync(join(ROOT, templateOf(machines)), 'utf8')
const USUAL = { page: 4747, machines: 4749 }

describe('composeOf', () => {
  it('leaves our file as it is on the usual ports', () => {
    expect(composeOf(template(0), 0, USUAL)).toBe(template(0).replaceAll('\r\n', '\n'))
    expect(composeOf(template(1), 1, USUAL)).toBe(template(1).replaceAll('\r\n', '\n'))
  })

  it('publishes other ports of the computer and keeps the ones inside', () => {
    for (const machines of [0, 1]) {
      const text = composeOf(template(machines), machines, { page: 4757, machines: 4759 })
      expect(text).toContain('"127.0.0.1:4757:4747"')
      expect(text).toContain('"${EVEN_KEEL_MACHINES_PUBLISH:-127.0.0.1}:4759:4749"')
    }
  })

  it('gives every further machine a name, a host name and a volume of its own', () => {
    const text = composeOf(template(3), 3, USUAL)
    const names = (pattern: RegExp) => [...text.matchAll(pattern)].map(([, name]) => name)
    expect(names(/^ {2}(machine[\w-]*):\n {4}image/gm)).toEqual(['machine', 'machine-2', 'machine-3'])
    expect(names(/hostname: (.+)/g)).toEqual(['even-keel', 'even-keel-machine', 'even-keel-machine-2', 'even-keel-machine-3'])
    expect(names(/- (.*):\/home\/node/g)).toEqual(['home', 'machine-home', 'machine-2-home', 'machine-3-home'])
    expect(text.slice(text.indexOf('\nvolumes:'))).toBe('\nvolumes:\n  home:\n  machine-home:\n  machine-2-home:\n  machine-3-home:\n')
  })

  it('refuses a file it does not know rather than write a wrong one', () => {
    expect(() => composeOf('services:\n', 0, { page: 4757, machines: 4749 })).toThrow()
    expect(() => composeOf(template(0), 2, USUAL)).toThrow()
  })
})

const service = (rest: object) => ({ image: 'ghcr.io/namerekt/even-keel:latest', hostname: 'even-keel', ...rest })
const HUB = service({ environment: { EVEN_KEEL_TOKEN: 'a'.repeat(64) }, ports: [{ target: 4747, published: '4757' }, { target: 4749, published: '4749' }] })
const MACHINE = service({ hostname: 'even-keel-machine', environment: { EVEN_KEEL_MACHINE: '1' } })

describe('hubIn', () => {
  it('reads the hub, its key and its machines from what Compose makes of the folder', () => {
    expect(hubIn(JSON.stringify({ services: { 'even-keel': HUB, machine: MACHINE } }))).toEqual({
      service: 'even-keel', port: 4757, key: 'a'.repeat(64), machines: [{ service: 'machine', host: 'even-keel-machine' }],
    })
  })

  it('finds no hub in another program, in machines alone, or behind a page that is not published', () => {
    for (const services of [{ web: { image: 'nginx', ports: [{ target: 80, published: '80' }] } }, { machine: MACHINE }, { 'even-keel': { ...HUB, ports: [] } }, {}]) {
      expect(hubIn(JSON.stringify({ services }))).toBeNull()
    }
    expect(hubIn('no such file')).toBeNull()
  })
})

it('knows the files it must not write over', () => {
  for (const name of ['compose.yaml', 'compose.yml', 'docker-compose.yml', 'compose.override.yaml', '.env']) expect(isComposeFile(name)).toBe(true)
  for (const name of ['.env.example', 'readme.md', 'my-compose.yaml', 'compose.txt']) expect(isComposeFile(name)).toBe(false)
})

describe('projectNameOf', () => {
  it('is the folder as Compose itself names it', () => {
    expect(projectNameOf('C:\\Users\\john\\Even Keel (2)', [])).toBe('evenkeel2')
    expect(projectNameOf('D:\\Кораблик', [])).toBe('even-keel')
  })

  it('is never the name of containers or volumes there already', () => {
    expect(projectNameOf('D:\\even-keel-docker', ['even-keel-docker', 'even-keel-docker-2'])).toBe('even-keel-docker-3')
  })
})

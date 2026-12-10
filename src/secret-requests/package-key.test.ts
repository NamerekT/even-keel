import { describe, expect, it } from 'vitest'
import type { KeyRules } from '../packages/keys.js'
import type { PackageRecord, PackagesFile, ServerEntry } from '../packages/model.js'
import { packageKeyOf } from './package-key.js'

const rules: KeyRules = { aliases: { GITHUB_PERSONAL_ACCESS_TOKEN: 'GITHUB_TOKEN' }, trackers: [] }

function record(servers: Record<string, ServerEntry>, over: Partial<PackageRecord> = {}): PackageRecord {
  return {
    kind: 'plugin',
    default: false,
    settings: {},
    installs: [{ id: 'i1', version: '1.0.0', at: '2026-12-10T08:00:00.000Z', extras: false, servers: Object.fromEntries(Object.entries(servers).map(([name, entry]) => [name, { entry }])) }],
    ...over,
  } as PackageRecord
}

const file: PackagesFile = {
  packages: {
    'photos@market': record({ photos: { command: 'npx', args: ['photos-mcp'], env: { PHOTOS_API_KEY: '${PHOTOS_API_KEY}', PHOTOS_URL: '${PHOTOS_URL:-https://photos.example.com}' } } }, { plugin: { name: 'photos', marketplace: 'market' } }),
    github: record({ code: { url: 'https://api.example.com/mcp', headers: { Authorization: 'Bearer ${GITHUB_PERSONAL_ACCESS_TOKEN}' } } }),
    plain: record({ notes: { command: 'notes-mcp' } }),
    off: record({ mail: { command: 'mail-mcp', env: { MAIL_TOKEN: '${MAIL_TOKEN}' } } }),
    gone: record({}, { removed: true, default: true }),
  },
  projects: { p1: { on: ['photos@market', 'github', 'plain'], off: ['off'], settings: {} } },
  pins: {},
} as unknown as PackagesFile

describe('packageKeyOf (BTN-2076)', () => {
  it("takes a package on in the project by its catalog name, its plugin's or its server's, and a key its servers read", () => {
    expect(packageKeyOf(file, rules, 'p1', 'photos@market', 'PHOTOS_API_KEY')).toEqual({ package: 'photos@market', key: 'PHOTOS_API_KEY' })
    expect(packageKeyOf(file, rules, 'p1', 'photos', 'PHOTOS_URL')).toEqual({ package: 'photos@market', key: 'PHOTOS_URL' })
    expect(packageKeyOf(file, rules, 'p1', 'code', 'GITHUB_TOKEN')).toEqual({ package: 'github', key: 'GITHUB_TOKEN' })
  })

  it("names a placeholder's pool variable when a tracker's alias renames it", () => {
    expect(packageKeyOf(file, rules, 'p1', 'github', 'GITHUB_PERSONAL_ACCESS_TOKEN')).toEqual({ package: 'github', key: 'GITHUB_TOKEN' })
  })

  it('refuses a package off, unknown or removed, and a key no server of it reads, saying why', () => {
    expect(packageKeyOf(file, rules, 'p1', 'off', 'MAIL_TOKEN')).toMatch(/package off is off in this project/)
    expect(packageKeyOf(file, rules, 'p2', 'photos', 'PHOTOS_API_KEY')).toMatch(/no package photos on in this project/)
    expect(packageKeyOf(file, rules, 'p1', 'gone', 'X')).toMatch(/Packages on: photos@market, github, plain/)
    expect(packageKeyOf(file, rules, 'p1', 'photos', 'OTHER')).toBe('The package photos@market does not read the key OTHER. Its keys: PHOTOS_API_KEY, PHOTOS_URL.')
    expect(packageKeyOf(file, rules, 'p1', 'plain', 'X')).toBe('The package plain reads no key: its servers take none.')
  })
})

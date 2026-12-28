import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'

// A lock that disagrees with its `package.json` is rewritten by the next `npm install`, which leaves the checkout
// dirty (BTN-2674). Each path is a literal, so a change of one of them picks this file for `test:changed`.

const SECTIONS = ['dependencies', 'devDependencies', 'optionalDependencies', 'peerDependencies'] as const

type Manifest = Partial<Record<(typeof SECTIONS)[number], Record<string, string>>>

const read = <T>(url: URL): T => JSON.parse(readFileSync(url, 'utf8')) as T

describe('package-lock.json', () => {
  it.each([
    ['the root', new URL('../package.json', import.meta.url), new URL('../package-lock.json', import.meta.url)],
    ['the desktop app', new URL('../desktop/package.json', import.meta.url), new URL('../desktop/package-lock.json', import.meta.url)],
  ])('lists the dependencies of %s in the sections package.json does', (_name, manifestFile, lockFile) => {
    const manifest = read<Manifest>(manifestFile)
    const locked = read<{ packages: { '': Manifest } }>(lockFile).packages['']
    const bySection = (of: Manifest) => Object.fromEntries(SECTIONS.map((section) => [section, of[section] ?? {}]))
    expect(bySection(locked)).toEqual(bySection(manifest))
  })
})

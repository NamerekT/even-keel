import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { matchPackages, wrongPackages } from '../scripts/desktop-packages.js'

let folder: string

beforeEach(() => {
  folder = mkdtempSync(join(tmpdir(), 'desktop-packages-'))
})
afterEach(() => rmSync(folder, { recursive: true, force: true }))

const write = (path: string, value: unknown) => {
  mkdirSync(dirname(join(folder, path)), { recursive: true })
  writeFileSync(join(folder, path), JSON.stringify(value))
}
const install = (path: string, version: string) => write(`${path}/package.json`, { version })

/** An app with one package of its own, which has one inside it, and an optional one of another system. */
function app(declared: Record<string, string> = { tldts: '7.6.10' }): void {
  write('package.json', { dependencies: declared })
  write('package-lock.json', {
    packages: {
      '': { dependencies: declared },
      'node_modules/tldts': { version: '7.6.10' },
      'node_modules/tldts/node_modules/@scope/inner': { version: '1.0.0' },
      'node_modules/other-system': { version: '2.0.0', optional: true },
    },
  })
}
const installAll = () => {
  install('node_modules/tldts', '7.6.10')
  install('node_modules/tldts/node_modules/@scope/inner', '1.0.0')
}

describe('wrongPackages', () => {
  it('finds nothing in an install of the lock, without the optional package of another system', () => {
    app()
    installAll()
    expect(wrongPackages(folder)).toEqual([])
  })

  it('names every package that is not there, a nested one too', () => {
    app()
    expect(wrongPackages(folder)).toEqual(['@scope/inner@1.0.0 (missing)', 'tldts@7.6.10 (missing)'])
  })

  it('names a package of another version', () => {
    app()
    installAll()
    install('node_modules/tldts', '7.0.0')
    expect(wrongPackages(folder)).toEqual(['tldts@7.6.10 (installed 7.0.0)'])
  })

  it('names a package of package.json the lock does not have', () => {
    app({ tldts: '7.6.10', added: '1.2.3' })
    installAll()
    expect(wrongPackages(folder)).toEqual(['added@1.2.3 (not in package-lock.json)'])
  })
})

describe('matchPackages', () => {
  it('installs nothing when the packages are the lock’s', () => {
    app()
    installAll()
    const npm = vi.fn()
    matchPackages(folder, npm)
    expect(npm).not.toHaveBeenCalled()
  })

  it('installs when a package is missing', () => {
    app()
    const npm = vi.fn(installAll)
    matchPackages(folder, npm)
    expect(npm).toHaveBeenCalledOnce()
  })

  it('fails with the name of a package the install did not bring', () => {
    app()
    expect(() => matchPackages(folder, () => install('node_modules/tldts', '7.6.10'))).toThrow('@scope/inner@1.0.0 (missing)')
  })
})

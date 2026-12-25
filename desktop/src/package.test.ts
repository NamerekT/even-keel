import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { expect, it } from 'vitest'
import { loadedByDesktop } from '../../scripts/desktop-files.js'

const ROOT = join(import.meta.dirname, '..', '..')
const { files, packages } = loadedByDesktop()

/** The lines under `files:` of the installer's settings. */
const packed = [.../^files:\r?\n((?: {2}(?:-|#) .*\r?\n)+)/m.exec(readFileSync(join(ROOT, 'desktop/electron-builder.yml'), 'utf8'))![1]!.matchAll(/^ {2}- (.*?)\r?$/gm)].map(([, line]) => line!)

it('packs every file the app loads, and no folder it does not', () => {
  const ours = packed.filter((line) => line.startsWith('dist/src/')).map((line) => line.slice('dist/'.length))
  const taken = (file: string) => ours.find((line) => (line.endsWith('/**') ? file.startsWith(line.slice(0, -2)) : file === line.replace(/\.js$/, '.ts')))
  const needed = [...files].filter((file) => file.startsWith('src/'))
  expect(needed.length).toBeGreaterThan(20)
  expect(needed.filter((file) => taken(file) === undefined)).toEqual([])
  expect(ours.filter((line) => !needed.some((file) => taken(file) === line))).toEqual([])
})

it('has every package it loads, of the version the service has', () => {
  const read = (path: string) => JSON.parse(readFileSync(join(ROOT, path), 'utf8')) as { dependencies: Record<string, string> }
  const [app, service] = [read('desktop/package.json'), read('package.json')]
  expect([...packages].sort()).toEqual(['electron', ...Object.keys(app.dependencies)].sort())
  const shared = Object.keys(app.dependencies).filter((name) => name in service.dependencies)
  expect(shared).toContain('playwright-core')
  expect(shared.map((name) => `${name} ${app.dependencies[name]}`)).toEqual(shared.map((name) => `${name} ${service.dependencies[name]!.replace(/^\^/, '')}`))
})

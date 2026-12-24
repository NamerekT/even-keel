import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { commandChecks, packageScripts } from './check-scripts.js'

const folders: string[] = []
const folder = (pkg?: string) => {
  const dir = mkdtempSync(join(tmpdir(), 'checks-'))
  folders.push(dir)
  if (pkg !== undefined) writeFileSync(join(dir, 'package.json'), pkg)
  return dir
}

afterEach(() => {
  for (const dir of folders.splice(0)) rmSync(dir, { recursive: true, force: true })
})

describe('packageScripts', () => {
  it("reads a folder's scripts, none without a good package.json", async () => {
    expect(await packageScripts(folder(JSON.stringify({ scripts: { test: 'vitest run', bad: 3 } })))).toEqual({ test: 'vitest run' })
    expect(await packageScripts(folder('{oops'))).toEqual({})
    expect(await packageScripts(folder())).toEqual({})
  })
})

describe('commandChecks', () => {
  it("names each command's check by the project's scripts and check commands, leaving the rest out", async () => {
    const dir = folder(JSON.stringify({ scripts: { verify: 'tsc --noEmit && vitest run', storage: 'node dist/storage.js' } }))
    const commands = ['npm run verify', 'npm run storage', 'git status', './ci.sh']
    const found = await commandChecks(dir, ['./ci.sh'], commands)
    expect(Object.keys(found)).toEqual(['npm run verify', './ci.sh'])
    expect(found['npm run verify']).toMatchObject({ kinds: ['types', 'test'], parts: [{ runner: 'tsc-types' }, { runner: 'vitest' }] })
    expect(found['./ci.sh']).toMatchObject({ kinds: ['check'], parts: [{ kind: 'check' }] })
    expect(await commandChecks(undefined, [], ['npm run verify'])).toMatchObject({ 'npm run verify': { kinds: ['check'], parts: [{ kind: 'check' }] } })
  })

  it("reads the scripts of the checkout's folder a command names, never of one outside it (BTN-2418)", async () => {
    const scripts = JSON.stringify({ scripts: { ci: 'vitest run' } })
    const outer = folder(scripts)
    const dir = join(outer, 'app')
    mkdirSync(join(dir, 'desktop'), { recursive: true })
    writeFileSync(join(dir, 'package.json'), JSON.stringify({ scripts: { desk: 'npm --prefix desktop run ci' } }))
    writeFileSync(join(dir, 'desktop', 'package.json'), scripts)
    const kinds = async (command: string) => (await commandChecks(dir, [], [command]))[command]?.kinds
    expect(await kinds('npm --prefix desktop run ci')).toEqual(['test'])
    expect(await kinds('npm run desk')).toEqual(['test'])
    expect(await kinds('npm --prefix .. run ci')).toEqual(['check'])
    expect(await kinds(`npm --prefix ${outer.replaceAll('\\', '/')} run ci`)).toEqual(['check'])
  })
})

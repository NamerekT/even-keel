import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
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
    expect(await commandChecks(dir, ['./ci.sh'], commands)).toEqual({
      'npm run verify': { kinds: ['types', 'test'], runners: ['tsc-types', 'vitest'] },
      './ci.sh': { kinds: ['check'], runners: [] },
    })
    expect(await commandChecks(undefined, [], ['npm run verify'])).toEqual({ 'npm run verify': { kinds: ['check'], runners: [] } })
  })
})

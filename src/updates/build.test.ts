import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { beginBuild, BUILD_FILE, endBuild, readBuild, runningCommit, unfinishedBuild } from './build.js'

const OLD = 'beef000000000000000000000000000000000000'
const NEW = 'c0ffee0000000000000000000000000000000000'

let root: string
beforeEach(() => { root = mkdtempSync(join(tmpdir(), 'build-mark-')) })
afterEach(() => rmSync(root, { recursive: true, force: true }))

describe('the mark of a build', () => {
  it('is whole only once the build ended, and a build begun anew is not', () => {
    beginBuild(root, OLD)
    expect(readBuild(root)).toEqual({ commit: OLD, whole: false })
    endBuild(root)
    expect(readBuild(root)).toEqual({ commit: OLD, whole: true })
    beginBuild(root, OLD)
    expect(readBuild(root)).toEqual({ commit: OLD, whole: false })
  })

  it('keeps the commit the build began at, whatever the checkout moved to meanwhile', () => {
    beginBuild(root, OLD)
    endBuild(root)
    expect(unfinishedBuild(readBuild(root), NEW)).toBe(true)
  })

  it('is none for an installation built before the mark, and a broken one is a cut build', () => {
    expect(readBuild(root)).toBeNull()
    beginBuild(root, OLD)
    writeFileSync(join(root, BUILD_FILE), '')
    expect(readBuild(root)).toEqual({ commit: null, whole: false })
  })
})

describe('unfinishedBuild', () => {
  it.each([
    ['a whole build of this commit', { commit: NEW, whole: true }, NEW, false],
    ['the code moved and its build never began', { commit: OLD, whole: true }, NEW, true],
    ['a build of this commit cut off', { commit: NEW, whole: false }, NEW, true],
    ['no mark: built by an older version', null, NEW, false],
    ['no checkout', { commit: null, whole: true }, null, false],
    // Such as a git that did not start during the build: nothing to compare.
    ['a whole build that names no commit', { commit: null, whole: true }, NEW, false],
  ])('%s', (_case, build, head, unfinished) => {
    expect(unfinishedBuild(build, head)).toBe(unfinished)
  })
})

describe('runningCommit', () => {
  it('is the build\'s for the compiled code and the checkout\'s for its sources', () => {
    const build = { commit: OLD, whole: true }
    expect(runningCommit(NEW, build, true)).toBe(OLD)
    expect(runningCommit(NEW, build, false)).toBe(NEW)
  })

  it('falls back to the checkout\'s without a whole build', () => {
    expect(runningCommit(NEW, null, true)).toBe(NEW)
    expect(runningCommit(NEW, { commit: OLD, whole: false }, true)).toBe(NEW)
    expect(runningCommit(null, null, true)).toBeNull()
  })
})

it('marks both builds of package.json first and last, so a cut anywhere in them shows', () => {
  const { scripts } = JSON.parse(readFileSync('package.json', 'utf8')) as { scripts: Record<string, string> }
  for (const name of ['build', 'build:machine']) {
    const steps = scripts[name]!.split(' && ')
    expect([steps.at(0), steps.at(-1)]).toEqual(['tsx scripts/build-mark.ts begin', 'tsx scripts/build-mark.ts end'])
  }
})

import { mkdtempSync, rmSync, utimesSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { majorOf, MajorVersions } from './version.js'

const roots: string[] = []

afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true })
})

function binary(): string {
  const root = mkdtempSync(join(tmpdir(), 'opencode-version-'))
  roots.push(root)
  const file = join(root, 'opencode')
  writeFileSync(file, 'one')
  return file
}

it('reads the major version of what --version prints', () => {
  expect(majorOf('1.19.6\n')).toBe(1)
  expect(majorOf('opencode v2.6.7')).toBe(2)
  expect(majorOf('10.0.0-beta.1')).toBe(10)
  expect(majorOf('')).toBeUndefined()
  expect(majorOf('Unexpected error')).toBeUndefined()
})

describe("the binaries' versions", () => {
  it('are asked once a build, and again after the binary changed', async () => {
    const file = binary()
    const print = vi.fn(async () => '1.19.6')
    const printNow = vi.fn(() => '2.6.7')
    const versions = new MajorVersions(print, printNow)
    expect(await versions.of(file, {})).toBe(1)
    expect(await versions.of(file, {})).toBe(1)
    expect(versions.now(file, {})).toBe(1)
    expect(print).toHaveBeenCalledTimes(1)
    expect(printNow).not.toHaveBeenCalled()
    print.mockResolvedValue('2.6.7')
    utimesSync(file, new Date(0), new Date(0))
    expect(versions.now(file, {})).toBe(2)
    expect(await versions.of(file, {})).toBe(2)
    expect(print).toHaveBeenCalledTimes(1)
  })

  it('are an error when unreadable, asked again the next time', async () => {
    const file = binary()
    const print = vi.fn(async () => 'Unexpected error')
    const versions = new MajorVersions(print, () => '')
    await expect(versions.of(file, {})).rejects.toThrow('gave no version: Unexpected error')
    expect(() => versions.now(file, {})).toThrow('gave no version: ')
    print.mockResolvedValue('2.6.7')
    expect(await versions.of(file, {})).toBe(2)
  })
})

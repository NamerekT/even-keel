import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { fetchNpmPackage } from '../agent/npm.js'
import { fetchOpenCode, openCodeBinaryIn, openCodePackage } from './release.js'

vi.mock('../agent/npm.js', async (original) => ({ ...await original<object>(), fetchNpmPackage: vi.fn(async () => {}) }))
afterEach(() => void vi.clearAllMocks())

describe('openCodePackage', () => {
  it('names the npm package of the platform', () => {
    expect(openCodePackage('win32', 'x64', false)).toBe('@opencode/cli-windows-x64')
    expect(openCodePackage('win32', 'arm64', false)).toBe('@opencode/cli-windows-arm64')
    expect(openCodePackage('linux', 'x64', false)).toBe('@opencode/cli-linux-x64')
    expect(openCodePackage('darwin', 'arm64', false)).toBe('@opencode/cli-darwin-arm64')
  })

  it('takes the musl build on a Linux without glibc', () => {
    expect(openCodePackage('linux', 'arm64', true)).toBe('@opencode/cli-linux-arm64-musl')
    expect(openCodePackage('darwin', 'x64', true)).toBe('@opencode/cli-darwin-x64')
  })

  it("names 1.x's package by its old name", () => {
    expect(openCodePackage('win32', 'x64', false, 1)).toBe('opencode-windows-x64')
    expect(openCodePackage('linux', 'arm64', true, 1)).toBe('opencode-linux-arm64-musl')
  })

  it('has none for a machine OpenCode is not built for', () => {
    expect(openCodePackage('freebsd', 'x64', false)).toBeNull()
    expect(openCodePackage('linux', 'ia32', false)).toBeNull()
  })
})

describe('fetchOpenCode', () => {
  it.each([['1.19.6', /^opencode-/], ['2.6.7', /^@opencode\/cli-/]])('takes %s from the package of its major version', async (version, name) => {
    await expect(fetchOpenCode(version, 'nowhere')).rejects.toThrow(`@${version} has no `)
    expect(fetchNpmPackage).toHaveBeenCalledWith(expect.stringMatching(name), version, 'nowhere', undefined)
  })
})

describe('openCodeBinaryIn', () => {
  it('is the native binary of the unpacked package', () => {
    const folder = join('state', 'cli', 'opencode', '2.6.7')
    expect(openCodeBinaryIn(folder, 'win32')).toBe(join(folder, 'bin', 'opencode.exe'))
    expect(openCodeBinaryIn(folder, 'linux')).toBe(join(folder, 'bin', 'opencode'))
  })
})

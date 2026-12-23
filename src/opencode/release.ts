import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { fetchNpmPackage, isMuslLinux } from '../agent/npm.js'
import { majorOf } from './version.js'

/** The npm package of OpenCode 2; 1.x stays in `opencode-ai`, which gets no 2.x (BTN-2318). */
export const OPENCODE_PACKAGE = '@opencode/cli'
/** What the names of the platform packages begin with: `@opencode/cli-linux-x64`, 1.x's `opencode-linux-x64`. */
export const platformPrefix = (major: number): string => (major >= 2 ? OPENCODE_PACKAGE : 'opencode')

/** The platforms OpenCode has a package of its native binary for, by Node's names (`postinstall.mjs` of 1.18.25 and 2.6.7). */
const PLATFORMS: Record<string, string> = { win32: 'windows', linux: 'linux', darwin: 'darwin' }
const ARCHS = ['x64', 'arm64']

/**
 * The npm package of the platform's binary, which `OPENCODE_PACKAGE` lists as an optional dependency; `null` — none. The
 * `-baseline` builds for an x64 without AVX2 are not taken: such a machine runs on the installed CLI (`cli` = `system`).
 */
export function openCodePackage(platform: NodeJS.Platform, arch: string, musl: boolean, major = 2): string | null {
  const name = PLATFORMS[platform]
  if (name === undefined || !ARCHS.includes(arch)) return null
  return `${platformPrefix(major)}-${name}-${arch}${platform === 'linux' && musl ? '-musl' : ''}`
}

/** The native binary of the platform's package unpacked into `folder`. */
export function openCodeBinaryIn(folder: string, platform: NodeJS.Platform = process.platform): string {
  return join(folder, 'bin', platform === 'win32' ? 'opencode.exe' : 'opencode')
}

/** Downloads the platform's npm package of `version` (MIT) and unpacks it into `into`, checked against its sha512. */
export async function fetchOpenCode(version: string, into: string, progress?: import('../agent/download.js').DownloadProgress): Promise<void> {
  const name = openCodePackage(process.platform, process.arch, isMuslLinux(), majorOf(version))
  if (name === null) throw new Error(`OpenCode has no build for ${process.platform}-${process.arch}`)
  await fetchNpmPackage(name, version, into, progress)
  if (!existsSync(openCodeBinaryIn(into))) throw new Error(`${name}@${version} has no ${openCodeBinaryIn('')}`)
}

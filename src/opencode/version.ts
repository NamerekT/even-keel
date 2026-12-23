import { statSync } from 'node:fs'

/** The major version in what `opencode --version` prints: `1.19.6`, or with a name or a `v` before it. */
export function majorOf(printed: string): number | undefined {
  const major = /(?:^|\s)v?(\d+)\.\d+\.\d+/.exec(printed)?.[1]
  return major === undefined ? undefined : Number(major)
}

/**
 * The binaries' major versions, read once a build: `--version` takes about 0.6 s and every turn needs the answer. A
 * version nobody could read is an error, never 1.x: OpenCode 2 given 1.x's plugins runs without them.
 */
export class MajorVersions {
  private readonly known = new Map<string, number>()

  constructor(private readonly print: (binary: string, env: NodeJS.ProcessEnv) => Promise<string>) {}

  async of(binary: string, env: NodeJS.ProcessEnv): Promise<number> {
    const build = buildOf(binary)
    const known = build === undefined ? undefined : this.known.get(build)
    if (known !== undefined) return known
    const printed = await this.print(binary, env)
    const major = majorOf(printed)
    if (major === undefined) throw new Error(`opencode --version gave no version: ${printed.trim().slice(0, 200)}`)
    if (build !== undefined) this.known.set(build, major)
    return major
  }
}

function buildOf(binary: string): string | undefined {
  try {
    const { mtimeMs, size } = statSync(binary)
    return `${binary}\0${mtimeMs}\0${size}`
  } catch {
    return undefined
  }
}

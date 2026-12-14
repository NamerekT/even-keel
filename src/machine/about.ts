import { execFile } from 'node:child_process'
import { hostname, release } from 'node:os'
import { promisify } from 'node:util'
import { readGitSetup } from '../git/setup.js'
import type { Git } from '../git/types.js'
import type { MachineAbout } from '../link/protocol.js'
import type { MachineRoot } from '../link/view.js'
import { installedClis } from './cli-report.js'

export interface AboutSources {
  /** Even Keel's version on this machine. */
  evenKeel: string
  /** The main folder of projects. */
  root: string | null
  /** Every folder of projects there (BTN-2126); without it the main one alone. */
  roots?: MachineRoot[]
  /** How Even Keel is run in this machine's terminal (`cliOf`); absent — the hub's own machine, which has no such folders. */
  cli?: string
  /** The commit of the checkout Even Keel runs from; none for a package of npm. */
  commit?: string | null
  /** Even Keel runs in a container (`inContainer`). */
  container?: boolean
  git: Git
  home: string
  /**
   * By agent, the version of the CLI its sessions run on, `null` — none (`cliReport`). Without it each installed CLI is
   * asked, found as a launch finds it (`installedClis`).
   */
  clis?: () => Promise<Record<string, string | null>>
}

/** The host name as a person names the machine: macOS's Bonjour suffix `.local` is not part of it. */
export function machineHost(host: string = hostname()): string {
  return host.replace(/\.local$/i, '') || host
}

/** `process.platform` and the release; on macOS the product version (15.x), not the Darwin kernel's (`os.release()`). */
export async function machineOs(): Promise<string> {
  if (process.platform === 'darwin') {
    try {
      const { stdout } = await promisify(execFile)('sw_vers', ['-productVersion'], { timeout: 5000 })
      if (stdout.trim() !== '') return `darwin ${stdout.trim()}`
    } catch {
      // the kernel's release is still a true answer
    }
  }
  return `${process.platform} ${release()}`
}

/**
 * What a machine tells the hub about itself (BTN-1242): enough for the hub's page to say what it can run before a
 * task goes there. A CLI that is missing or silent is `null`, never a failure of the report. Sent at each handshake;
 * the CLIs then follow live in the machine's panel (`AccountView.clis`, BTN-1502).
 */
export async function machineAbout(sources: AboutSources): Promise<MachineAbout> {
  const git = await readGitSetup(sources.git, sources.home, () => null, async () => null)
  const agents = await (sources.clis ?? installedClis)()
  return {
    host: machineHost(),
    os: await machineOs(),
    evenKeel: sources.evenKeel,
    node: process.versions.node,
    git: git.version,
    agents,
    gitUser: git.name !== null && git.email !== null,
    ...(git.name !== null && { gitName: git.name }),
    ...(git.email !== null && { gitEmail: git.email }),
    root: sources.root,
    ...(sources.cli !== undefined && { roots: sources.roots ?? (sources.root === null ? [] : [{ folder: sources.root }]), cli: sources.cli }),
    ...(typeof sources.commit === 'string' && { commit: sources.commit }),
    ...(sources.container === true && { container: true as const }),
  }
}

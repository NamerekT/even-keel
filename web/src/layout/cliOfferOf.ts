import type { CliCopyView } from '../../../src/agent/cli-state.js'

/** Where a copy of a CLI is offered: the hub, or a machine elsewhere that follows the hub's choice (BTN-1516). */
export interface CliHere {
  /** The installed CLI is missing here: on the hub Yours finds none, on a machine its CLI is not found. */
  missing: boolean
  /** A person can install the CLI here: not in a container (BTN-1539). */
  installable: boolean
  /** The command the service there runs for "Install" (BTN-1502); none — it cannot run one. */
  runs?: string
  /** The machine's name; none — the hub. */
  machine?: string
}

/**
 * A button of the offer: each one command, sent by `CliOffer` alone. `fetch` — a machine elsewhere downloads again the
 * hub's copy its own download of failed (BTN-2015).
 */
export type CliAction = 'install' | 'again' | 'checked' | 'latest' | 'download' | 'retry' | 'fetch' | 'system'

export interface CliOfferView {
  /** `progress` — the hub's download; `coming` — a machine downloads the hub's copy itself; `offer` — the buttons. */
  state: 'progress' | 'coming' | 'offer'
  /** The copy's download failed, or the source is a copy not downloaded yet. */
  problem: 'failed' | 'missing' | null
  /** The installed CLI is missing: `command` — the command stands under the lead, `none` — nobody can install it here. */
  install: 'command' | 'none' | null
  actions: CliAction[]
  primary: CliAction | null
}

/**
 * What the page offers for an agent's CLI (BTN-1830), the same on the hub and on a machine elsewhere: the copy and the
 * source are always the hub's, `here` says where the CLI is looked for and who could install it. Where nobody can
 * install it, Even Keel's copies are the way: the checked one, the primary, then the latest. `actions` are in the order
 * they stand, the primary last. `copy` absent — Even Keel keeps no copy of the agent: a machine still gets its install.
 * `null` — nothing to offer.
 */
export function cliOfferOf(copy: CliCopyView | undefined, here: CliHere, { systemAllowed, emphasis = false }: { systemAllowed: boolean; emphasis?: boolean }): CliOfferView | null {
  if (copy === undefined) {
    if (here.machine === undefined || !here.missing) return null
    const actions: CliAction[] = here.installable ? ['again', ...(here.runs !== undefined ? ['install' as const] : [])] : []
    return { state: 'offer', problem: null, install: here.installable ? 'command' : 'none', actions, primary: actions.includes('install') ? 'install' : null }
  }
  const onCopy = copy.source !== 'system'
  const waiting = onCopy && copy.status !== 'ready'
  const missingSystem = !onCopy && here.missing
  const empty = { problem: null, install: null, actions: [], primary: null }
  if (here.machine !== undefined && onCopy && (copy.status === 'ready' || copy.status === 'downloading')) return { ...empty, state: 'coming', actions: ['again'] }
  if (!waiting && !missingSystem && copy.status !== 'failed') return null
  if (copy.status === 'downloading') return { ...empty, state: 'progress' }
  const noInstall = missingSystem && !here.installable
  const actions: CliAction[] = [onCopy || copy.status === 'failed' ? (copy.status === 'failed' ? 'retry' : 'download') : 'checked']
  if (noInstall && copy.latest !== undefined) actions.push('latest')
  if (waiting && !here.missing && systemAllowed) actions.push('system')
  if (missingSystem && !noInstall && here.runs !== undefined) actions.push('install')
  if (missingSystem && !noInstall) actions.push('again')
  const primary = actions.includes('install') ? 'install' : noInstall && actions[0] === 'checked' ? 'checked' : emphasis ? actions[0]! : null
  return {
    state: 'offer',
    problem: copy.status === 'failed' ? 'failed' : waiting ? 'missing' : null,
    install: missingSystem ? (noInstall ? 'none' : 'command') : null,
    // The primary stands last, at the right (docs/design/blocks.md, "Buttons").
    actions: primary === null ? actions : [...actions.filter((action) => action !== primary), primary],
    primary,
  }
}

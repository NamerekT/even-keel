/**
 * The git server in the project wizard (BTN-2728): with a machine besides the main one ticked, the others take the
 * project from a git server, and one not on it yet is sent there from the main machine when the project is made.
 */
import type { AddressState, GitSource, ProjectCheck } from '../../../src/state.js'
import { sendOf, useGitServer, type GitServer, type GitServerOf, type Send } from './gitServer.js'
import { hubAlso, mainOf, pickedMachines, remoteOf, type WizardMachine } from './machinePicks.js'
import { cloneTyped, type WizardFields } from './projectWizard.js'

/** What the check read of the wizard's folder. */
export type ServerRepo = Pick<ProjectCheck['repo'], 'read' | 'root' | 'current'>

/** The folder to ask about; `null` — no other machine takes the project, or it comes from the server already. */
export function serverAsk(fields: WizardFields, machines: WizardMachine[], repo: ServerRepo | null): GitServerOf | null {
  const remote = remoteOf(fields, repo?.read ?? null)
  if (remote === null || cloneTyped(fields) || repo?.root == null) return null
  if (pickedMachines(fields, machines, remote).length === 0 && !hubAlso(fields, machines, remote)) return null
  const branch = fields.branch.trim() || repo.current || 'main'
  return { from: mainOf(fields, machines)!.id, folder: repo.root, branch, noRemote: remote === '' }
}

export interface ServerHold {
  /** The block shows: something is left to do about the server. */
  shown: boolean
  /** What the draft adds. */
  send: Send
  /** The block holds "Add": `own` — the address is just blank. */
  gap: { own: boolean } | null
  /** An answer is awaited. */
  pending: boolean
}

export function serverHold(ask: GitServerOf | null, server: { source: GitSource | null; checked: AddressState | undefined }, address: string): ServerHold {
  const { source, checked } = server
  if (ask === null) return { shown: false, send: {}, gap: null, pending: false }
  const typed = address.trim() !== ''
  const send = sendOf(source, checked, address, false)
  const pending = source === null || (source.state === 'noRemote' && typed && checked === undefined)
  return {
    shown: source !== null && source.state !== 'ready' && source.state !== 'none',
    send: send ?? {},
    gap: send !== null || pending ? null : { own: source?.state === 'noRemote' && !typed },
    pending,
  }
}

export type WizardGitServer = ServerHold & { server: GitServer }

export function useWizardGitServer(fields: WizardFields, machines: WizardMachine[], repo: ServerRepo | null): WizardGitServer {
  const ask = serverAsk(fields, machines, repo)
  const server = useGitServer(ask, fields.serverAddress)
  return { server, ...serverHold(ask, server, fields.serverAddress) }
}

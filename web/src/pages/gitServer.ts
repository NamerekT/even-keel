/**
 * The git server of a project's folder as the windows that connect a machine see it (BTN-2726): asked of the machine
 * that has the folder, and an address typed for a project without one, checked from there while it is typed.
 */
import { useEffect, useState } from 'react'
import { noticeOf } from '../../../src/notice/notice.js'
import type { AddressState, GitSource } from '../../../src/state.js'
import { useLive } from '../live/context.js'
import type { FolderPlace } from './machinePicks.js'

const ADDRESS_DELAY_MS = 700

export interface GitServer {
  /** `null` while it is asked. */
  source: GitSource | null
  /** What the typed address holds; `undefined` — nothing typed, or it is still being asked. */
  checked: AddressState | undefined
  /** Asks the machine with the folder again: it was off the link. */
  recheck: () => void
}

/** `machine` — the one being connected, `null` — nothing to ask about. */
export function useGitServer(project: string, machine: string | null, address: string): GitServer {
  const { read } = useLive()
  const [round, setRound] = useState(0)
  const asked = `${machine} ${round}`
  const [answer, setAnswer] = useState<{ asked: string; source: GitSource } | null>(null)
  const source = answer !== null && answer.asked === asked ? answer.source : null
  useEffect(() => {
    if (machine === null) return
    let live = true
    const take = (next: GitSource) => live && setAnswer({ asked, source: next })
    read<GitSource>('machines/source', { project, machine }).then(take, (error: unknown) => take({ state: 'unreachable', from: '', branch: '', notice: noticeOf(error) }))
    return () => {
      live = false
    }
  }, [project, asked])

  const url = source?.state === 'noRemote' ? address.trim() : ''
  const [checks, setChecks] = useState<Record<string, AddressState>>({})
  const checked = url === '' ? undefined : checks[url]
  useEffect(() => {
    if (url === '' || checked !== undefined || machine === null) return
    let live = true
    const timer = setTimeout(() => {
      const take = (state: AddressState) => live && setChecks((before) => ({ ...before, [url]: state }))
      read<{ state: AddressState }>('machines/address', { project, machine, url }).then(
        (found) => take(found.state),
        () => take('denied'),
      )
    }, ADDRESS_DELAY_MS)
    return () => {
      live = false
      clearTimeout(timer)
    }
  }, [project, machine, url, checked])

  const recheck = () => {
    setChecks({})
    setRound((before) => before + 1)
  }
  return { source, checked, recheck }
}

/** What `machines/connect` takes about the git server: `send` — the project goes there first. */
export type Send = { send?: true; address?: string }

/** `null` — the window cannot be submitted yet; `clone` — the project's clone is already in the folder. */
export function sendOf(source: GitSource | null, checked: AddressState | undefined, address: string, clone: boolean): Send | null {
  if (clone) return {}
  switch (source?.state) {
    case 'none':
    case 'ready':
      return {}
    case 'notPushed':
      return { send: true }
    case 'noRemote':
      return checked === 'empty' ? { send: true, address: address.trim() } : null
    default:
      return null
  }
}

/** The hub's folder of a project as the folder field takes it: the folder around it is the one "projects folder". */
export function hubPlaceOf(repo: string): { place: FolderPlace; name: string } {
  const path = repo.replace(/(?<=[^\\/])[\\/]+$/, '')
  const found = /^(.*)[\\/]([^\\/]+)$/.exec(path)
  if (found === null) return { place: { root: null }, name: path }
  return { place: { root: found[1] === '' ? '/' : found[1]! }, name: found[2]! }
}

import type { AccountView } from '../account/model.js'
import type { MachineAbout } from '../link/view.js'
import type { Notice } from '../notice/notice.js'
import { OPENCODE } from './name.js'
import type { OpenCodeMoveBlocker, OpenCodeMoveState } from './upgrade.js'
import { majorOf } from './version.js'

/** One place of the "Move to OpenCode 2" window: the hub's own machine or a machine elsewhere (BTN-2730). */
export interface OpenCodeMovePlace {
  /** Absent — the hub's own machine. */
  machine?: string
  name: string
  online: boolean
  version: string
  state: OpenCodeMoveState
  /** Empty when the machine cannot be asked. */
  commands: string[]
  /** `oldBuild` — its Even Keel does not know the move. */
  blocker?: OpenCodeMoveBlocker | 'oldBuild'
  output: string
  error?: Notice
}

export interface MovePlaceSource {
  machine?: string
  name: string
  online: boolean
  /** The accounts panel as last posted; absent — none since the service's start. */
  panel?: Pick<AccountView, 'openCodeMove' | 'clis'>
  about?: Pick<MachineAbout, 'agents' | 'openCode1'> | null
}

export function isOpenCode1(version: string | null | undefined): boolean {
  return typeof version === 'string' && majorOf(version) === 1
}

/** The places that have OpenCode 1 or a move to tell of, in the order of `sources`. */
export function openCodeMovePlaces(sources: MovePlaceSource[]): OpenCodeMovePlace[] {
  return sources.flatMap(({ machine, name, online, panel, about }): OpenCodeMovePlace[] => {
    const place = { ...(machine !== undefined && { machine }), name, online }
    if (panel?.openCodeMove !== undefined) return [{ ...place, ...panel.openCodeMove }]
    // Without a panel only what the machine told at its last handshake is known.
    const version = panel === undefined ? about?.openCode1 ?? about?.agents[OPENCODE] : panel.clis?.[OPENCODE]
    if (!isOpenCode1(version)) return []
    return [{ ...place, version: version!, state: 'ready' as const, commands: [], output: '', ...(panel !== undefined && { blocker: 'oldBuild' as const }) }]
  })
}

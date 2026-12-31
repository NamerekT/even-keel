import { notice } from '../../../src/notice/notice.js'
import type { OpenCodeMovePlace } from '../../../src/opencode/move-places.js'
import type { EvenKeelState } from '../../../src/state.js'

const COMMANDS = ['npm uninstall -g opencode-ai', 'npm install -g @opencode/cli@2.0.4']
const OUTPUT = 'removed 1 package in 2s\nadded 3 packages in 9s\n'
const OLD = '1.18.25'

const place = (rest: Partial<OpenCodeMovePlace> & Pick<OpenCodeMovePlace, 'name'>): OpenCodeMovePlace =>
  ({ online: true, version: OLD, state: 'ready', commands: COMMANDS, output: '', ...rest })

/**
 * `?opencode=move` (BTN-2730): OpenCode 1 on the hub's machine and on machines elsewhere — one that moves, one whose
 * npm folder is closed, one off the link, one on a binary of its own. `?opencode=progress`: a move under way, one done,
 * one failed, one on an old build.
 */
export function withOpenCodeMove(state: EvenKeelState, params: URLSearchParams): EvenKeelState {
  const mode = params.get('opencode')
  if (mode !== 'move' && mode !== 'progress') return state
  const name = (id: string, fallback: string) => state.machineNames?.[id] ?? fallback
  const laptop = { machine: 'machine-1', name: name('machine-1', 'Example laptop') }
  const desktop = { machine: 'machine-2', name: name('machine-2', 'Example desktop') }
  const own = { name: name(state.ownMachine ?? 'pc', 'Workstation') }
  const openCodeMoves = mode === 'move' ? [
    place(own),
    place({ ...laptop, blocker: 'notWritable' }),
    place({ ...desktop, online: false, commands: [] }),
    place({ machine: 'machine-3', name: 'Example mini', blocker: 'bin' }),
  ] : [
    place({ ...own, state: 'installing', output: 'removed 1 package in 2s\n' }),
    place({ ...laptop, version: '2.0.4', state: 'done', output: OUTPUT }),
    place({ ...desktop, state: 'failed', output: 'npm error code EBUSY\n', error: notice('openCodeMove.inUse', {}) }),
    place({ machine: 'machine-3', name: 'Example mini', blocker: 'oldBuild', commands: [] }),
  ]
  return { ...state, openCodeMoves }
}

export function fakeOpenCodeMoveCommand(state: EvenKeelState, name: string, body: Record<string, unknown>): EvenKeelState | null {
  if (name !== 'account/moveOpenCode' && name !== 'machines/moveOpenCode') return null
  const machine = name === 'machines/moveOpenCode' ? String(body.machine) : undefined
  return { ...state, openCodeMoves: state.openCodeMoves?.map((each) => (each.machine === machine ? { ...each, state: 'installing' as const, output: 'removed 1 package in 2s\n' } : each)) }
}

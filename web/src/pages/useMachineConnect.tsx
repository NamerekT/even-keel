import { type ReactNode, useEffect, useRef, useState } from 'react'
import type { EvenKeelState, ProjectPool } from '../../../src/state.js'
import { t } from '../i18n/index.js'
import { useCommand } from '../live/useCommand.js'
import { ConnectMachineDialog, type ConnectDraft } from './ConnectMachine.js'
import { JobWindow } from './JobWindow.js'

/** The window asked for: "Connect", of one machine or any, or the hub's switch where it has no folder of the project. */
interface Ask {
  hubOn: boolean
  only?: string
  draft?: ConnectDraft
}

export interface MachineConnect {
  connect: (only?: string) => void
  turnHubOn: () => void
  windows: ReactNode
}

/** The hub as the window takes a machine: its folder is the project's repository (`repo`), in the pool or not. */
function hubRow(pool: ProjectPool): ProjectPool['others'] {
  const pooled = pool.machines.find((each) => each.own)
  if (pooled !== undefined) return [{ id: pooled.id, name: pooled.name, own: true, online: true, folder: pooled.folder, root: null }]
  return pool.others.filter((each) => each.own)
}

/**
 * The windows that connect a machine to a project, and the window of the job (BTN-1271). The job's Cancel gives the
 * window it came from back, with everything typed in it (BTN-2726).
 */
export function useMachineConnect({ project, pool, state, reload }: { project: string; pool: ProjectPool | null; state: EvenKeelState | null; reload: () => void }): MachineConnect {
  const { send } = useCommand()
  const [open, setOpen] = useState<Ask | null>(null)
  const started = useRef<Ask | null>(null)
  const running = useRef(false)
  const job = state?.jobs?.find((each) => each.kind === 'machine' && each.project === project)
  const done = job?.done === true
  const gone = job === undefined

  useEffect(() => {
    if (!gone) {
      running.current = !done
      // A finished connection changed the pool: read it again.
      if (done) {
        started.current = null
        reload()
      }
      return
    }
    if (!running.current) return
    // The job went away unfinished: it was cancelled.
    running.current = false
    if (started.current !== null) setOpen(started.current)
    started.current = null
    reload()
  }, [gone, done])

  const others = pool === null || open === null ? [] : open.hubOn ? hubRow(pool) : pool.others.filter((each) => open.only === undefined || each.id === open.only)
  const windows = (
    <>
      {open !== null && pool !== null && (
        <ConnectMachineDialog
          project={project}
          others={others}
          pooled={pool.machines}
          home={pool.home}
          hubOn={open.hubOn}
          draft={open.draft}
          onClose={() => setOpen(null)}
          onStarted={(draft) => {
            started.current = { ...open, draft }
            setOpen(null)
            reload()
          }}
        />
      )}
      {job !== undefined && (
        <JobWindow
          job={job}
          title={t.pool.window}
          stepLabel={(id) => t.creation.window.steps[id] ?? id}
          done={{ label: t.pool.done, onDone: () => void send('job/close', { id: job.id }) }}
          undoNote={job.steps.some((step) => step.id === 'machine-send') ? t.pool.undoableSent : t.pool.undoable}
        />
      )}
    </>
  )
  return { connect: (only) => setOpen({ hubOn: false, only }), turnHubOn: () => setOpen({ hubOn: true }), windows }
}

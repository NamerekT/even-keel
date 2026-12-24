import type { ReactNode } from 'react'
import { Link } from 'react-router'
import type { Notice } from '../../../src/notice/notice.js'
import type { EvenKeelState } from '../../../src/state.js'
import { t } from '../i18n/index.js'
import { machinePath } from '../machineColor.js'
import { Said } from '../ui/ProjectLinks.js'
import type { FixableWait } from '../waits.js'
import { ChainWaits } from './ChainWaits.js'
import { NoticeFixButton } from './FixButtons.js'
import { PullFixButton } from './PullButtons.js'
import { TrackerFixButtons } from './TrackerFixButtons.js'

interface Props {
  state: EvenKeelState
  project: string
  /** What the strip's tip would say: the state's own line, over the reasons. */
  note: ReactNode
  waits: FixableWait[]
  queueWait: Notice | undefined
  /** The refusal of the last command of the chain's buttons. */
  error: Notice | null
}

/** What stands in the way of the chain, each with its button, in the window of the run strip (BTN-2252). */
export function RunWindow({ state, project, note, waits, queueWait, error }: Props) {
  return (
    <>
      {error !== null && (
        <div className="run-window__part run-window__part--error">
          <p className="run-window__text">
            <Said notice={error} />
          </p>
          <NoticeFixButton project={project} notice={error} />
          <PullFixButton state={state} project={project} error={error} />
          <TrackerFixButtons state={state} project={project} error={error} />
        </div>
      )}
      {note !== null && <div className="run-window__part run-window__part--state">{note}</div>}
      {waits.map((wait, index) => (
        <div key={`${wait.kind}-${index}`} className="run-window__part">
          <ChainWaits project={project} waits={[wait]} className="run-window__text" />
        </div>
      ))}
      {queueWait !== undefined && (
        <div className="run-window__part">
          <p className="run-window__text">
            <Said notice={queueWait} />
          </p>
          {queueWait.code === 'chain.queueHeldAway' && (
            <Link className="button button--small notice-fix" to={machinePath(queueWait.params.machine)}>
              {t.fix.machine}
            </Link>
          )}
        </div>
      )}
    </>
  )
}

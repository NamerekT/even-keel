import { isModelRefusal, type LaunchErrorKind } from '../../../src/sessions/launch-error.js'
import type { EvenKeelState, SessionView } from '../../../src/state.js'
import { say, t } from '../i18n/index.js'
import { useLive } from '../live/context.js'
import { chainStatus, taskProject } from '../state.js'
import { Band } from '../ui/blocks.js'
import { FixButton, NoticeFixButton } from './FixButtons.js'
import { nextLaunch } from './runUnderWay.js'
import './launchFailure.css'

interface Props {
  session: SessionView
  kind: LaunchErrorKind
  /** The chain waits on this task. */
  current: boolean
}

/**
 * A session that stands on an error of its launch (BTN-2734): what happened and what to do, with the way to the launch;
 * once the launch has changed, what the next session runs on and when it starts.
 */
export function LaunchFailure({ session, kind, current }: Props) {
  const { state } = useLive()
  if (state === null) return null
  const project = taskProject(state, session.task)
  const when = startsWhen(state, project, current)
  const launch = <FixButton project={project} fix={{ to: 'launch', task: session.task }} />
  const words = t.session.launchFailure

  if (session.relaunch === true) {
    const next = nextLaunch(state, project, session.task)
    return (
      <Band tone="note" className="launch-failure" action={launch}>
        <p>{words.next} <b>{next.name}</b>, <b>{next.account}</b>.</p>
        <p className="launch-failure__do">{words.starts(when)}</p>
      </Band>
    )
  }

  const notice = session.apiErrorNotice
  const happened =
    notice?.code === 'account.copilotOff'
      ? words.copilot
      : notice?.code === 'chain.modelUnavailable'
        ? words.model(notice.params.model, notice.params.agent ?? 'OpenCode')
        : notice?.code === 'copilot.modelUnavailable'
          ? words.copilotModel(notice.params.model)
          : notice === undefined
            ? session.apiError
            : say(notice)
  const todo =
    notice?.code === 'account.copilotOff'
      ? words.turnOn(when)
      : kind === 'error' && !isModelRefusal(notice?.code)
        ? words.retry(when)
        : words.choose(when)

  return (
    <Band
      tone="error"
      className="launch-failure"
      // A refusal of a model is mended by the launch alone: its notice leads to the settings, where the button already goes.
      action={<>{launch}<NoticeFixButton project={project} notice={isModelRefusal(notice?.code) ? null : (notice ?? null)} here="launch" /></>}
    >
      <p className="launch-failure__says" title={happened ?? undefined}>{happened}</p>
      <p className="launch-failure__do">{todo}</p>
    </Band>
  )
}

/** The end of the sentence about the new session: by where the project's chain is. */
function startsWhen(state: EvenKeelState, project: string, current: boolean): string {
  const words = t.session.launchFailure.when
  const status = chainStatus(state.chain, project)
  if (status.kind === 'running') return current ? words.now : words.reached
  if (status.kind === 'queued') return words.queued(status.position)
  // A pause on the model's refusal goes by itself with the new launch.
  if (status.kind === 'paused') return isModelRefusal(status.error?.code) ? words.now : words.paused
  return words.stopped
}

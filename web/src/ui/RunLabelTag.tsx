import { taskRunText, type TaskRun } from '../../../src/sessions/runs.js'
import { t } from '../i18n/index.js'
import { useMissingModels } from '../live/context.js'
import { BangIcon, EffortBarsIcon } from './icons.js'
import { effortLevel, runView } from './runLabel.js'
import './runLabel.css'

/**
 * An effort as its bar scale after the text before it, a word's space apart (`spaced`); nothing for an effort without
 * a scale, whose word stays in the tip of what holds it.
 */
export function EffortBars({ effort, spaced, className }: { effort: string | null; spaced: boolean; className: string }) {
  const level = effortLevel(effort)
  if (level === null || effort === null) return null
  return <span className={className}>{spaced && ' '}<EffortBarsIcon level={level} label={effort} /></span>
}

/**
 * What a task's sessions run on (`state.runs`): the provider, the model without its route, the effort as a bar scale. A
 * model the provider's account lacks (`state.missingModels`, BTN-2042) stands as written after a warning mark.
 */
export function RunLabelTag({ run, as: Tag = 'span' }: { run: TaskRun; as?: 'span' | 'li' }) {
  const { provider, model, effort, missing } = runView(run, useMissingModels())
  // A run of machines alone (BTN-1623) has nothing to label here: its machines are the machine tag.
  if (provider === null && effortLevel(effort) === null) return null
  return (
    <Tag className={`tag run-label${missing ? ' run-label--missing' : ''}`} title={missing ? `${taskRunText(run)}\n${t.session.modelMissing}` : taskRunText(run)}>
      {provider !== null && <span className="run-label__provider">{provider}{model !== null && ' | '}</span>}
      {missing && <span className="run-label__mark"><BangIcon /></span>}
      {model !== null && <span className="run-label__model">{model}</span>}
      <EffortBars effort={effort} spaced={provider !== null} className="run-label__effort" />
    </Tag>
  )
}

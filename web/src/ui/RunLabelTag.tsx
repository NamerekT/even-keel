import { profileText } from '../../../src/sessions/runs.js'
import { t } from '../i18n/index.js'
import { useMissingModels } from '../live/context.js'
import { BangIcon, EffortBarsIcon } from './icons.js'
import { effortLevel, runView, type RunLook } from './runLabel.js'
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
 * What a task's sessions run on (`runLookOf`): the provider, the model without its route, the effort as a bar scale; its
 * tip names the profile and the account. A model the provider's account lacks (`state.missingModels`, BTN-2042) stands
 * as written after a warning mark.
 */
export function RunLabelTag({ run, as: Tag = 'span' }: { run: RunLook; as?: 'span' | 'li' }) {
  const { provider, model, effort, missing } = runView(run, useMissingModels())
  // A profile of a window or a prompt alone has only its name to show.
  const named = provider === null && effortLevel(effort) === null ? run.profile : undefined
  if (provider === null && effortLevel(effort) === null && named === undefined) return null
  const tip = [profileText(run), run.profile && t.launch.profileTip(run.profile), run.account && t.launch.accountTip(run.account), missing && t.session.modelMissing]
  return (
    <Tag className={`tag run-label${missing ? ' run-label--missing' : ''}`} title={tip.filter(Boolean).join('\n')}>
      {named !== undefined && <span className="run-label__model">{named}</span>}
      {provider !== null && <span className="run-label__provider">{provider}{model !== null && ' | '}</span>}
      {missing && <span className="run-label__mark"><BangIcon /></span>}
      {model !== null && <span className="run-label__model">{model}</span>}
      <EffortBars effort={effort} spaced={provider !== null} className="run-label__effort" />
    </Tag>
  )
}

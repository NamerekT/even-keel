import { t } from '../i18n/index.js'
import { useMissingModels } from '../live/context.js'
import { BangIcon, EffortBarsIcon } from './icons.js'
import { FoundText } from './FoundText.js'
import { effortLevel, runSearchText, runText, runView, type RunLook } from './runLabel.js'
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
 * What a task's sessions run on (`taskRunLook`, a profile's own by `runLookOf`): the agent, the model without its
 * route, the effort as a bar scale; its tip names the profile and the account. A model the provider's account lacks
 * (`state.missingModels`, BTN-2042) stands as written after a warning mark. `found` — the words of a list's search,
 * marked where the tag spells them; one found only in what it does not spell (the effort, the profile, the account, the
 * model's full name) marks the whole tag.
 */
export function RunLabelTag({ run, as: Tag = 'span', found = [] }: { run: RunLook; as?: 'span' | 'li'; found?: readonly string[] }) {
  const { provider, model, effort, missing } = runView(run, useMissingModels())
  // A profile of a window or a prompt alone has only its name to show.
  const named = provider === null && effortLevel(effort) === null ? run.profile : undefined
  if (provider === null && effortLevel(effort) === null && named === undefined) return null
  const spelled = [named, provider, model].map((part) => part?.toLowerCase() ?? '')
  const unspelled = found.some((word) => runSearchText(run).toLowerCase().includes(word) && !spelled.some((part) => part.includes(word)))
  const tip = [runText(run), run.profile && t.launch.profileTip(run.profile), run.account && t.launch.accountTip(run.account), missing && t.session.modelMissing]
  return (
    <Tag className={`tag run-label${missing ? ' run-label--missing' : ''}${unspelled ? ' run-label--found' : ''}`} title={tip.filter(Boolean).join('\n')}>
      {named !== undefined && <span className="run-label__model"><FoundText text={named} words={found} /></span>}
      {provider !== null && <span className="run-label__provider"><FoundText text={provider} words={found} />{model !== null && ' | '}</span>}
      {missing && <span className="run-label__mark"><BangIcon /></span>}
      {model !== null && <span className="run-label__model"><FoundText text={model} words={found} /></span>}
      <EffortBars effort={effort} spaced={provider !== null} className="run-label__effort" />
    </Tag>
  )
}

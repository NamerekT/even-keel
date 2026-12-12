import { useEffect, useState } from 'react'
import type { AccountEntry } from '../../../src/account/model.js'
import type { ModelRoute, ModelRows } from '../../../src/sessions/model-view.js'
import type { ProfileFields } from '../../../src/sessions/profiles.js'
import { t } from '../i18n/index.js'
import { AgentIcon } from '../layout/accountParts.js'
import { useLive } from '../live/context.js'
import { SuggestField } from '../ui/SuggestField.js'
import { Tipped } from '../ui/Tipped.js'
import { modelOf, modelText, routeLines, type DraftModel, type ModelOffer, type RouteLine } from './profileModel.js'
import { Field } from './settingsParts.js'
import { providerName } from './settingsRun.js'

/** The most models the list shows at once, the best fits of the typed text: an OpenRouter key alone brings hundreds. */
const LISTED = 200

/** The models of every account for the editor's list, read as it opens; `null` — not answered yet. */
export function useModelRows(): ModelRows | null {
  const { read } = useLive()
  const [rows, setRows] = useState<ModelRows | null>(null)
  useEffect(() => {
    let live = true
    read<ModelRows>('launch/models', {}).then(
      (answer) => live && setRows(answer),
      () => live && setRows({ rows: [], open: [] }),
    )
    return () => {
      live = false
    }
  }, [])
  return rows
}

interface ModelFieldProps {
  id: string
  draft: DraftModel
  offers: readonly ModelOffer[]
  known: { agents: readonly string[]; open: readonly string[]; agent: string }
  loading: boolean
  invalid: boolean
  disabled: boolean
  onChange: (model: DraftModel) => void
}

/** The one model field of a profile (BTN-2105): a model is picked by its name or typed by its id, its agents' icons at the right. */
export function ModelField({ id, draft, offers, known, loading, invalid, disabled, onChange }: ModelFieldProps) {
  // What is typed until the field is left: the draft keeps the id, the field then shows the model's name.
  const [typed, setTyped] = useState<string | null>(null)
  return (
    <SuggestField
      id={id}
      className="settings__text"
      value={typed ?? modelText(offers, draft)}
      options={offers.map((offer) => ({
        value: offer.text,
        label: offer.label,
        keywords: offer.keywords,
        mark: <AgentMarks agents={offer.agents} />,
      }))}
      limit={LISTED}
      loading={loading}
      placeholder={t.launch.editor.modelPlaceholder}
      invalid={invalid}
      disabled={disabled}
      onBlur={() => setTyped(null)}
      onChange={(text) => {
        setTyped(text)
        onChange(modelOf(text, offers, known))
      }}
    />
  )
}

function AgentMarks({ agents }: { agents: readonly string[] }) {
  if (agents.length === 0) return null
  return (
    <span className="profile-model__agents" role="img" aria-label={agents.map(providerName).join(', ')} title={agents.map(providerName).join(', ')}>
      {agents.map((agent) => (
        <AgentIcon key={agent} agent={agent} />
      ))}
    </span>
  )
}

/** Where the profile runs among the connected accounts and where a part of it does not reach the session. */
export function ProfileRoutes({ routes, accounts, fields }: { routes: readonly ModelRoute[]; accounts: readonly AccountEntry[]; fields: ProfileFields }) {
  const lines = routeLines(routes, accounts, fields)
  if (lines.length === 0) return null
  const text = t.launch.editor.routes
  return (
    <Field
      className="settings__field"
      label={text.title}
      hint={text.hint}
      control={
        <ul className="profile-routes">
          {lines.map((line) => (
            <li key={JSON.stringify(line)} className="profile-routes__row" data-state={line.state}>
              <span className="profile-routes__agent">
                <AgentIcon agent={line.agent} />
                {providerName(line.agent)}
              </span>
              <span className="profile-routes__source">
                <span className="tag">{t.account.access[line.access]}</span>
              </span>
              <span className={line.model === null ? 'profile-routes__model' : 'profile-routes__model profile-routes__model--id'} title={line.model ?? undefined}>
                {line.model ?? (line.state === 'none' ? text.none : text.byDefault)}
              </span>
              <Tipped focusable inline tip={<RouteTip line={line} effort={fields.effort} />} className="profile-routes__state">
                <span className="profile-routes__dot" />
              </Tipped>
            </li>
          ))}
        </ul>
      }
    />
  )
}

function RouteTip({ line, effort }: { line: RouteLine; effort: string | null }) {
  const text = t.launch.editor.routes
  if (line.why.length === 0) return <>{line.state === 'full' ? text.full : text.noneTip}</>
  return (
    <>
      {line.why.map((why) => (
        <span key={why} className="profile-routes__why">
          {why === 'effort' ? text.effort(effort ?? '') : text[why]}
        </span>
      ))}
    </>
  )
}

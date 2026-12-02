import { useId, type ReactNode } from 'react'
import type { Way } from '../accountAdd.js'
import { PROVIDERS, type Provider } from '../accounts.js'
import { t } from '../i18n/index.js'
import { HelpTip } from '../pages/settingsParts.js'
import { CheckIcon, CodexIcon, CopilotIcon, GiftIcon, KeyIcon, ServerIcon, TerminalIcon } from '../ui/icons.js'
import { Tipped } from '../ui/Tipped.js'
import { AgentIcon, ProviderHint } from './accountParts.js'

export interface WayText {
  title: string
  gets: string
  tip: string
  next: string
  rule: string
  action: string
}

/** A way's card texts, the hub's add dialog's and a machine elsewhere's alike. */
export function wayText(provider: Provider, way: Way): WayText {
  return (t.addAccount.way[provider] as Record<string, WayText>)[way.id]!
}

export function wayIcon(provider: Provider, way: Way): ReactNode {
  if (way.kind === 'key') return <KeyIcon />
  if (way.kind === 'cloud') return <ServerIcon />
  if (way.id === 'chatgpt') return <CodexIcon />
  if (way.id === 'copilot') return <CopilotIcon />
  if (way.id === 'free') return <GiftIcon />
  if (way.id === 'machine') return <TerminalIcon />
  return <AgentIcon agent={provider} />
}

interface ProviderTilesProps {
  /** The provider's CLI is not found where the account signs in: its tile gets the tag. */
  missing: (provider: Provider) => boolean
  /** Why a tile with the tag is worth opening, as a tip (a machine elsewhere installs the CLI from it). */
  missingTip?: string
  busy?: boolean
  onPick: (provider: Provider) => void
}

/** Whose account it is: a tile a provider, the hub's dialog's and a machine elsewhere's alike (BTN-1999). */
export function ProviderTiles({ missing, missingTip, busy = false, onPick }: ProviderTilesProps) {
  return (
    <div className="add-package__kinds account-add__providers">
      {PROVIDERS.map((provider) => {
        const lacks = missing(provider)
        const tile = (
          <button key={provider} type="button" className="add-package__kind" disabled={busy} onClick={() => onPick(provider)}>
            <span className="add-package__kind-icon">
              <AgentIcon agent={provider} />
            </span>
            <span className="add-package__kind-title">{t.account.agents[provider]}</span>
            {lacks && <span className="tag account-add__missing">{t.account.cliNotFound}</span>}
            <ProviderHint provider={provider} className="add-package__kind-desc" />
          </button>
        )
        return lacks && missingTip !== undefined ? (
          <Tipped key={provider} className="account-add__way-tip" tip={missingTip} align="start">
            {tile}
          </Tipped>
        ) : tile
      })}
    </div>
  )
}

interface WayCardsProps {
  provider: Provider
  ways: readonly Way[]
  picked: Way
  onPick: (way: Way) => void
  /** The "?" of the heading: what the picked way needs; empty — the fields under the cards hold it. */
  help: string
  /** Why a way cannot be taken here; null — it can. Such a card stays, greyed with the tip (a machine elsewhere). */
  off?: (way: Way) => string | null
}

/** A provider's ways to sign in, as cards to pick one from: the hub's dialog's and a machine elsewhere's alike. */
export function WayCards({ provider, ways, picked, onPick, help, off }: WayCardsProps) {
  const group = useId()
  return (
    <fieldset className="add-package__field">
      <legend className="add-package__label add-package__legend">
        <span className="add-package__label-row">
          {t.addAccount.ways}
          {help !== '' && <HelpTip text={help} align="start" />}
        </span>
      </legend>
      <div className="account-add__ways">
        {ways.map((each, index) => {
          const card = wayText(provider, each)
          const why = off?.(each) ?? null
          const label = (
            <label key={each.id} className="account-add__way" aria-disabled={why === null ? undefined : 'true'}>
              <input type="radio" name={group} value={each.id} checked={each.id === picked.id} disabled={why !== null} onChange={() => onPick(each)} />
              <span className="account-add__way-icon">{wayIcon(provider, each)}</span>
              <span className="account-add__way-title">
                {card.title}
                {why === null && <HelpTip text={card.tip} align="start" />}
              </span>
              <span className="account-add__way-check">
                <CheckIcon />
              </span>
              <span className="account-add__way-gets">{card.gets}</span>
            </label>
          )
          return why === null ? label : (
            <Tipped key={each.id} className="account-add__way-tip" tip={why} align={index % 2 === 0 ? 'start' : 'end'}>
              {label}
            </Tipped>
          )
        })}
      </div>
    </fieldset>
  )
}

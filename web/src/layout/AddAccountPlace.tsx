import { useId, useState, type CSSProperties } from 'react'
import type { AccountEntry } from '../../../src/account/model.js'
import type { MachineSignIn } from '../../../src/state.js'
import { HUB_PLACE } from '../accountAdd.js'
import type { Provider } from '../accounts.js'
import type { MachineAddChoice } from '../machineAdd.js'
import { t } from '../i18n/index.js'
import { CheckIcon } from '../ui/icons.js'
import { MachineMark } from '../ui/MachineIcon.js'
import { Tipped } from '../ui/Tipped.js'
import { MachineCliInstall } from './MachineCliInstall.js'
import { MachineWays } from './MachineWays.js'
import { ProviderTiles } from './wayCards.js'
import './machineAccounts.css'

export interface Place {
  id: string
  /** The machine's id, the hub's own one for `HUB_PLACE`: its icon (BTN-1595). */
  machine: string
  name: string
  color: string | undefined
  online: boolean
}

/**
 * The first step of "Add account" while the hub has machines elsewhere (BTN-1308): the hub or one machine on the link,
 * `initial` picked; a machine off the link is off with why.
 */
export function PlacePick({ places, initial, onNext }: { places: Place[]; initial: string; onNext: (place: string) => void }) {
  const group = useId()
  const [picked, setPicked] = useState(initial)
  const words = t.addAccount.place
  return (
    <form
      className="add-package__form"
      onSubmit={(event) => {
        event.preventDefault()
        onNext(picked)
      }}
    >
      <div className="add-package__body">
        <fieldset className="add-package__field">
          <legend className="add-package__label add-package__legend">{words.legend}</legend>
          <div className="account-add__ways">
            {places.map((place, index) => {
              const card = (
                <label key={place.id} className="account-add__way account-add__place" style={{ '--machine': place.color } as CSSProperties} aria-disabled={place.online ? undefined : 'true'}>
                  <input type="radio" name={group} value={place.id} checked={place.id === picked} disabled={!place.online} onChange={() => setPicked(place.id)} />
                  <span className="account-add__way-icon"><MachineMark id={place.machine} color={place.color} /></span>
                  <span className="account-add__way-title">{place.name}</span>
                  <span className="account-add__way-check">
                    <CheckIcon />
                  </span>
                  <span className="account-add__way-gets">{place.id === HUB_PLACE ? words.hub : place.online ? words.machine : words.offline}</span>
                </label>
              )
              return place.online ? card : (
                <Tipped key={place.id} className="account-add__place-tip" tip={t.machinePanel.view.addOffline(place.name)} align={index % 2 === 0 ? 'start' : 'end'}>
                  {card}
                </Tipped>
              )
            })}
          </div>
        </fieldset>
      </div>
      <footer className="add-package__foot">
        <span className="add-package__spacer" />
        <button type="submit" className="button button--primary">
          {words.next}
        </button>
      </footer>
    </form>
  )
}

interface AgentsProps {
  machine: MachineSignIn
  /** The hub's accounts: a long token is tied to one of them. */
  accounts: AccountEntry[]
  busy: boolean
  failure: string | null
  back: (() => void) | null
  onPick: (choice: MachineAddChoice) => void
  /** The machine took a long token: the account is there. */
  onAdded: () => void
}

/**
 * A new account on a machine elsewhere, after "Where it signs in": the hub's providers (BTN-1999), then their ways
 * (`MachineWays`), each signing in through the machine's CLI or kept by the machine. A provider whose CLI the machine
 * lacks opens its install there instead (`MachineCliInstall`, BTN-1502); a sign-in started goes on in `MachineLoginDialog`.
 */
export function MachineAgents({ machine, accounts, busy, failure, back, onPick, onAdded }: AgentsProps) {
  const [provider, setProvider] = useState<Provider | null>(null)
  const [installing, setInstalling] = useState<Provider | null>(null)
  const missing = (each: Provider) => machine.missing.includes(each)
  // The step stays while the CLI is missing: once the machine finds it, its tile is there to pick.
  if (installing !== null && missing(installing)) {
    return <MachineCliInstall machine={machine} agent={installing} back={() => setInstalling(null)} />
  }
  if (provider !== null) {
    return (
      <MachineWays
        machine={machine}
        provider={provider}
        accounts={accounts}
        busy={busy}
        failure={failure}
        back={() => setProvider(null)}
        onSign={(method) => onPick({ agent: provider, missing: false, ...(method !== undefined && { method }) })}
        onAdded={onAdded}
      />
    )
  }
  return (
    <>
      <div className="add-package__body">
        <p className="add-package__lead">{t.addAccount.providerLead}</p>
        <ProviderTiles missing={missing} missingTip={t.machinePanel.view.addNoCli(machine.name)} busy={busy} onPick={(each) => (missing(each) ? setInstalling(each) : setProvider(each))} />
      </div>
      {failure !== null && <p role="alert" className="notice notice--error add-package__failure">{failure}</p>}
      {back !== null && (
        <footer className="add-package__foot">
          <button type="button" className="button" disabled={busy} onClick={back}>
            ← {t.account.back}
          </button>
          <span className="add-package__spacer" />
        </footer>
      )}
    </>
  )
}

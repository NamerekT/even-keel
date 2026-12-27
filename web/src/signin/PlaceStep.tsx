import { useId, useState, type CSSProperties } from 'react'
import { t } from '../i18n/index.js'
import { CheckIcon } from '../ui/icons.js'
import { MachineMark } from '../ui/MachineIcon.js'
import { Tipped } from '../ui/Tipped.js'
import { HUB_PLACE } from './target.js'
import '../layout/machineAccounts.css'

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

import { useEffect, useId, useRef, useState } from 'react'
import { Link } from 'react-router'
import { guideUrl } from '../../../src/docs-site.js'
import type { Notice } from '../../../src/notice/notice.js'
import type { OpenCodeMovePlace } from '../../../src/opencode/move-places.js'
import { say, t } from '../i18n/index.js'
import { useLive } from '../live/context.js'
import { whilePressed } from '../live/press.js'
import { machinePath } from '../machineColor.js'
import { HelpTip } from '../pages/settingsParts.js'
import { useBackdropClose } from '../ui/backdrop.js'
import { CommandBlock, SectionLabel } from '../ui/blocks.js'
import { CloseIcon } from '../ui/icons.js'
import { Output } from './accountParts.js'
import { useCliSwitch } from './CliOffer.js'
import { cliText } from './cliText.js'
import { movable, moveEach, moveOffered, placeKey } from './openCodeMoveOf.js'
import { openCodeMoveText } from './openCodeMoveText.js'
import '../tools/addPackage.css'
import './openCodeMove.css'

const GUIDE = guideUrl('clis', 'from-opencode-1-to-opencode-2')

/**
 * "Move to OpenCode 2" and its window (BTN-2730). The button stands while a place has OpenCode 1 — on a machine's page
 * while the place `only` does; the window stays open past the end of the move, to show how it went.
 */
export function OpenCodeMove({ only }: { only?: string }) {
  const { state } = useLive()
  const [open, setOpen] = useState(false)
  const places = state?.openCodeMoves ?? []
  const offered = moveOffered(only === undefined ? places : places.filter((place) => placeKey(place) === only))
  return <>
    {offered && <button type="button" className="button button--small open-code-move__button" onClick={() => setOpen(true)}>{openCodeMoveText().move}</button>}
    {open && <MoveDialog places={places} onClose={() => setOpen(false)} />}
  </>
}

function MoveDialog({ places, onClose }: { places: OpenCodeMovePlace[]; onClose: () => void }) {
  const { state, command } = useLive()
  const checked = useCliSwitch('opencode')
  const [left, setLeft] = useState<ReadonlySet<string>>(new Set())
  const [refused, setRefused] = useState<Record<string, Notice>>({})
  const [sending, setSending] = useState(false)
  const dialog = useRef<HTMLDialogElement>(null)
  const heading = useId()
  const backdrop = useBackdropClose(dialog, onClose)
  useEffect(() => { dialog.current?.showModal() }, [])
  const text = openCodeMoveText()
  const copy = state?.cliCopies?.opencode
  const picked = places.filter((place) => movable(place) && !left.has(placeKey(place)))
  const toggle = (key: string) => setLeft((was) => new Set(was.has(key) ? [...was].filter((each) => each !== key) : [...was, key]))
  const start = () => whilePressed(async () => {
    setSending(true)
    setRefused({})
    setRefused(await moveEach(picked, command))
    setSending(false)
  })
  return <dialog ref={dialog} className="add-package" aria-labelledby={heading} onCancel={(event) => { if (event.target === event.currentTarget) { event.preventDefault(); onClose() } }} {...backdrop}>
    <div className="add-package__frame">
      <header className="add-package__head">
        <h2 id={heading} className="add-package__title">{text.title}</h2>
        <button type="button" className="panel__close" aria-label={t.common.close} onClick={onClose}><CloseIcon /></button>
      </header>
      <div className="add-package__body open-code-move">
        <ul className="open-code-move__changes">{text.changes.map((change) => <li key={change}>{change}</li>)}</ul>
        {places.length === 0 ? <p className="open-code-move__state">{text.none}</p> : <SectionLabel>{text.places}</SectionLabel>}
        {places.length > 0 && <ul className="open-code-move__places">
          {places.map((place) => {
            const key = placeKey(place)
            const failure = refused[key] ?? place.error
            return <li key={key} className="open-code-move__place">
              <label className="open-code-move__name">
                <input type="checkbox" checked={movable(place) && !left.has(key)} disabled={!movable(place)} onChange={() => toggle(key)} />
                <strong>{place.machine === undefined ? place.name || text.thisComputer : place.name}</strong>
                <span className="tag">{`OpenCode ${place.version}`}</span>
              </label>
              {(!place.online || place.blocker === undefined) && <p className="open-code-move__state" role="status">{place.online ? text.states[place.state] : text.offline}</p>}
              {place.online && place.blocker !== undefined && <p className="notice notice--warn">
                {text.blockers[place.blocker]}
                {place.blocker === 'bin' && <HelpTip text={text.binTip} align="start" />}
                {place.blocker === 'oldBuild' && place.machine !== undefined && <> <Link to={machinePath(place.machine)} onClick={onClose}>{t.machinePage.open}</Link></>}
              </p>}
              {place.commands.length > 0 && place.state !== 'done' && <>
                <p className="open-code-move__lead">{place.blocker === undefined ? text.commands : text.byHand}</p>
                <CommandBlock command={place.commands.join('\n')} />
              </>}
              {place.output !== '' && <Output text={place.output} open={place.state !== 'done'} />}
              {failure !== undefined && <p className="open-code-move__problem" role="alert">{say(failure)}</p>}
            </li>
          })}
        </ul>}
        {copy !== undefined && <div className="open-code-move__keep">
          <p>{copy.source === 'system' ? text.keep : text.keeping}</p>
          {copy.source === 'system' && <button type="button" className="button button--small" disabled={checked.sending} onClick={() => checked.pick('checked')}>{cliText().switch}</button>}
          {checked.failure !== null && <p className="open-code-move__problem" role="alert">{say(checked.failure)}</p>}
        </div>}
        <a className="open-code-move__guide" href={GUIDE} target="_blank" rel="noreferrer">{text.guide}</a>
      </div>
      <footer className="add-package__foot">
        <span className="add-package__spacer" />
        <button type="button" className="button" onClick={onClose}>{t.common.close}</button>
        <button type="button" className="button button--primary" disabled={sending || picked.length === 0} onClick={() => void start()}>{text.start}</button>
      </footer>
    </div>
    {checked.dialog}
  </dialog>
}

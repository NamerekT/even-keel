import { useId, useState, type ReactNode } from 'react'
import { Link } from 'react-router'
import type { AccountEntry } from '../../../src/account/model.js'
import { resetTexts } from '../i18n/reset-texts.js'
import { useLive } from '../live/context.js'
import { useCommand } from '../live/useCommand.js'
import { BottomSheet } from '../ui/BottomSheet.js'
import { LimitResetIcon, OpenOutIcon } from '../ui/icons.js'
import { standBeside } from '../ui/keepBeside.js'
import { Tipped } from '../ui/Tipped.js'
import { usePopoverMenu } from '../ui/usePopoverMenu.js'
import { lastResets, resetDaysOf, resetLine, resetRows, resetSite } from './limitResets.js'
import './accountResets.css'

/**
 * An account row's limit resets (BTN-981): `line` under the name, whose press opens the list beside it; on a phone
 * `icon` in the row's compact cell while a reset ends soon, else `item` of the row's menu, both opening `sheet`.
 */
export function useRowResets(entry: AccountEntry, now: Date): { line: ReactNode; icon: ReactNode; item?: { label: string; pick: () => void }; sheet: ReactNode } {
  const { state } = useLive()
  const [sheet, setSheet] = useState(false)
  const days = resetDaysOf(state)
  const line = resetLine(entry, now, days)
  if (line === null) return { line: null, icon: null, sheet: null }
  const texts = resetTexts()
  const open = () => setSheet(true)
  const near = line.stage !== 'far'
  return {
    line: <ResetsLine entry={entry} now={now} days={days} />,
    icon: near ? <button type="button" className="limit-resets__icon icon-button" aria-label={line.long} aria-haspopup="dialog" onClick={open}><LimitResetIcon /></button> : null,
    ...(!near && { item: { label: texts.menu(entry.limits!.resets!.available), pick: open } }),
    sheet: sheet ? <BottomSheet title={texts.title} onClose={() => setSheet(false)}><ResetsList entry={entry} now={now} days={days} /></BottomSheet> : null,
  }
}

function ResetsLine({ entry, now, days }: { entry: AccountEntry; now: Date; days: number }) {
  const { open, setOpen, root, button, menu, onKeyDown } = usePopoverMenu<HTMLDivElement>(placeList)
  const heading = useId()
  const line = resetLine(entry, now, days)!
  return <div ref={root} className="limit-resets">
    <button ref={button} type="button" className={`limit-resets__line${line.stage === 'far' ? '' : ' limit-resets__line--near'}`}
      aria-haspopup="dialog" aria-expanded={open} onClick={() => setOpen(!open)}>
      <LimitResetIcon /><span className="limit-resets__long">{line.long}</span><span className="limit-resets__short">{line.short}</span>
    </button>
    <div ref={menu} popover="manual" role="dialog" aria-labelledby={heading} className="limit-resets__pop" onKeyDown={onKeyDown}>
      {open && <>
        <h3 id={heading} className="limit-resets__title">{resetTexts().title}</h3>
        <ResetsList entry={entry} now={now} days={days} />
      </>}
    </div>
  </div>
}

function placeList(element: HTMLElement, at: DOMRect) {
  const edge = 8
  element.style.left = `${Math.max(edge, Math.min(at.left, window.innerWidth - element.offsetWidth - edge))}px`
  standBeside(element, at)
}

/** Each reset: its kind and end, what it would give back now and the time left; then where to press it and as whom. */
function ResetsList({ entry, now, days }: { entry: AccountEntry; now: Date; days: number }) {
  const texts = resetTexts()
  const { rows, more } = resetRows(entry, now, days)
  const email = entry.status?.email ?? null
  return <div className="limit-resets__list">
    <ul className="limit-resets__rows">{rows.map((row, index) => <li key={index} className="limit-resets__row">
      <strong>{row.title}</strong>
      <span className={`limit-resets__end${row.near ? ' limit-resets__end--near' : ''}`}>{row.until}</span>
      <span className="limit-resets__aside">{row.gives.length === 0 ? row.none : <>
        <span>{texts.givesBack}</span>{row.gives.map(({ name, percent }) => <span key={name}>{name} <strong>{percent}%</strong></span>)}
      </>}</span>
      {row.left !== null && <span className="limit-resets__aside limit-resets__end">{row.left}</span>}
    </li>)}</ul>
    {more !== null && <p className="limit-resets__more">{more}</p>}
    <div className="limit-resets__foot">
      {email !== null && <span className="limit-resets__more">{texts.signIn(email)}</span>}
      <ResetSiteLink entry={entry} />
    </div>
  </div>
}

/** To the provider's page where the reset is pressed: Even Keel never spends one. */
export function ResetSiteLink({ entry }: { entry: AccountEntry }) {
  const site = resetSite(entry)
  return <a className="button button--small limit-resets__site" href={site.url} target="_blank" rel="noreferrer">{resetTexts().open(site.name)}<OpenOutIcon /></a>
}

/**
 * The header's icon beside the account while a reset of any account is on its last day. The press goes to the accounts
 * and takes the icon away for these resets.
 */
export function LastResetsLink({ accounts, now }: { accounts: AccountEntry[]; now: Date }) {
  const { state } = useLive()
  const { send } = useCommand()
  const last = lastResets(accounts, state, now)
  if (last.length === 0) return null
  return <Tipped acts className="account-block__resets" tip={last.map(({ id, text }) => <span key={id}>{text}</span>)}>
    <Link to="/accounts" className="account-block__resets-link" aria-label={last.map(({ text }) => text).join('\n')}
      onClick={() => void send('notices/dismiss', { entries: Object.fromEntries(last.map(({ id, stamp }) => [id, stamp])) })}>
      <LimitResetIcon />
    </Link>
  </Tipped>
}

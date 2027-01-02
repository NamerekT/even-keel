import type { ReactNode } from 'react'
import { t } from '../i18n/index.js'
import { FirstIcon, LastIcon, NextIcon, PrevIcon } from './icons.js'
import { PAGE_SIZES } from './pageSize.js'
import { Select } from './Select.js'
import '../pages/settings.css'
import './pager.css'

interface Props {
  /** What is turned, for a screen reader. */
  label: string
  /** Where the reader is, at the left: "Page 2 of 5", "1–10 of 43". */
  text: string
  /** From 0. */
  page: number
  last: boolean
  /** Arrows of 44 px on a narrow screen. */
  touch?: boolean
  /**
   * The last page, from 0, of a table's (BTN-2790): arrows to the first and the last page join, all four named as pages
   * rather than "Newer" and "Older". A narrow screen leaves the two outer ones out.
   */
  end?: number
  /** A control between the place and the arrows. */
  children?: ReactNode
  onPage: (page: number) => void
}

/** The number of rows on a page, a child of the `Pager` of a table or of a list that takes the same number (BTN-2790). */
export function PageSizePick({ size, onPick }: { size: number; onPick: (size: number) => void }) {
  return (
    <span className="pager__size">
      <span className="pager__size-label" aria-hidden="true">
        {t.table.size}
      </span>
      <Select className="settings__text" label={t.table.size} value={String(size)} options={PAGE_SIZES.map((each) => ({ value: String(each), label: String(each) }))} onChange={(next) => onPick(Number(next))} />
    </span>
  )
}

/** The line under a list cut into pages: the place at the left, the arrows at the right (BTN-2510). Its owner leaves it out of a list of one page. */
export function Pager({ label, text, page, last, touch = false, end, children, onPage }: Props) {
  const pages = end !== undefined
  const back = pages ? t.pager.previous : t.pager.newer
  const forth = pages ? t.pager.next : t.pager.older
  const arrow = (name: string, off: boolean, to: number, icon: ReactNode, outer = false) => (
    <button type="button" className={`button button--small${outer ? ' pager__outer' : ''}`} aria-label={name} title={name} disabled={off} onClick={() => onPage(to)}>
      {icon}
    </button>
  )
  return (
    <nav className={`pager turn-strip${touch ? ' pager--touch' : ''}`} aria-label={label}>
      <span className="pager__place">{text}</span>
      {children}
      <span className="pager__arrows">
        {pages && arrow(t.pager.first, page === 0, 0, <FirstIcon />, true)}
        {arrow(back, page === 0, page - 1, <PrevIcon />)}
        {arrow(forth, last, page + 1, <NextIcon />)}
        {pages && arrow(t.pager.last, last, end, <LastIcon />, true)}
      </span>
    </nav>
  )
}

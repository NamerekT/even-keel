import { t } from '../i18n/index.js'
import { NextIcon, PrevIcon } from './icons.js'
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
  onPage: (page: number) => void
}

/** The line under a list cut into pages: the place at the left, "Newer" and "Older" at the right (BTN-2510). Its owner leaves it out of a list of one page. */
export function Pager({ label, text, page, last, touch = false, onPage }: Props) {
  return (
    <nav className={`pager turn-strip${touch ? ' pager--touch' : ''}`} aria-label={label}>
      <span>{text}</span>
      <span className="pager__arrows">
        <button type="button" className="button button--small" aria-label={t.pager.newer} title={t.pager.newer} disabled={page === 0} onClick={() => onPage(page - 1)}>
          <PrevIcon />
        </button>
        <button type="button" className="button button--small" aria-label={t.pager.older} title={t.pager.older} disabled={last} onClick={() => onPage(page + 1)}>
          <NextIcon />
        </button>
      </span>
    </nav>
  )
}

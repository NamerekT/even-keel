/** The window of a browser's sign-ins: the sites, the way out of one or of all but the kept (BTN-2704). */
import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { noticeOf, type Notice } from '../../../src/notice/notice.js'
import type { SiteRow } from '../../../src/browser/site-book.js'
import { say, t } from '../i18n/index.js'
import { useNarrow } from '../layout/useNarrow.js'
import type { SignInsSource, SiteList } from '../live/signIns.js'
import { Band } from '../ui/blocks.js'
import { ConfirmDialog } from '../ui/ConfirmDialog.js'
import { CloseIcon, LockIcon, LockOpenIcon, WebPageIcon } from '../ui/icons.js'
import { ListWindow } from '../ui/ListWindow.js'
import { Loading } from '../ui/Loader.js'
import { pageOf } from '../ui/pageOf.js'
import { Pager } from '../ui/Pager.js'
import { NoticeFixButton } from './FixButtons.js'
import './signIns.css'

/** A row's height before one is on the screen to measure. */
const ROW = { wide: 44, narrow: 60 }
/** The busy mark of "Sign out of all", which no site is named like. */
const ALL = ''

const words = () => t.session.chat.live.signIns

function when({ open, openedAt }: SiteRow, now = new Date()): string {
  if (open) return words().open
  const day = (at: Date) => new Date(at.getFullYear(), at.getMonth(), at.getDate()).getTime()
  // Rounded: a day of a clock change is not 24 hours.
  const days = Math.round((day(now) - day(new Date(openedAt))) / 86_400_000)
  return days <= 0 ? words().today : days === 1 ? words().yesterday : words().daysAgo(days)
}

interface Props {
  source: SignInsSource
  /** The id of the session's project, for the button under a failure. */
  project: string | null
  onClose: () => void
}

export function SignIns({ source, project, onClose }: Props) {
  const text = words()
  const [list, setList] = useState<SiteList | null>(null)
  const [failed, setFailed] = useState<Notice | null>(null)
  /** Why the last sign-out or mark did not go through; the list stays. */
  const [refused, setRefused] = useState<Notice | null>(null)
  const [attempt, setAttempt] = useState(0)
  const [kept, setKept] = useState<ReadonlySet<string>>(new Set())
  /** Signed out in this opening: the rows stay where they are, so nothing jumps from under the pointer. */
  const [out, setOut] = useState<ReadonlySet<string>>(new Set())
  const [busy, setBusy] = useState<string | null>(null)
  const [asking, setAsking] = useState(false)
  const [search, setSearch] = useState('')
  const [page, setPage] = useState(0)
  const rows = useRef<HTMLDivElement>(null)
  const narrow = useNarrow()
  const [size, setSize] = useState(9)
  /** The marks on their way: a sign-out of all goes after them. */
  const marking = useRef<Promise<unknown>>(Promise.resolve())

  useEffect(() => {
    let left = false
    setFailed(null)
    source.read().then(
      (read) => {
        if (left) return
        setList(read)
        setKept(new Set(read.kept))
      },
      (error: unknown) => left || setFailed(noticeOf(error)),
    )
    return () => void (left = true)
  }, [attempt])

  const measure = () => {
    const box = rows.current
    if (box === null) return
    const style = getComputedStyle(box)
    const room = box.clientHeight - (parseFloat(style.paddingTop) || 0) - (parseFloat(style.paddingBottom) || 0)
    const row = box.querySelector<HTMLElement>('.site-logins__row')?.offsetHeight || (narrow ? ROW.narrow : ROW.wide)
    const fits = Math.max(1, Math.floor(room / row))
    if (room > 0 && fits !== size) setSize(fits)
  }
  const measured = useRef(measure)
  measured.current = measure
  useLayoutEffect(() => measured.current())
  useEffect(() => {
    if (typeof ResizeObserver === 'undefined' || rows.current === null) return
    const changes = new ResizeObserver(() => measured.current())
    changes.observe(rows.current)
    return () => changes.disconnect()
  }, [])

  const sites = list?.sites ?? []
  const query = search.trim().toLowerCase()
  const found = sites.filter(({ site, addresses }) => [site, ...addresses].some((each) => each.toLowerCase().includes(query)))
  const shown = pageOf(found, page, size)
  const marked = sites.filter(({ site }) => kept.has(site) && !out.has(site)).length
  const leaving = sites.filter(({ site }) => !kept.has(site) && !out.has(site)).map(({ site }) => site)

  const signOut = (site: string | null, sitesOut: string[]) => {
    setBusy(site ?? ALL)
    setRefused(null)
    marking.current
      .then(() => source.signOut(site))
      .then(
        () => {
          setOut((now) => new Set([...now, ...sitesOut]))
          setAsking(false)
        },
        (error: unknown) => setRefused(noticeOf(error)),
      )
      .finally(() => setBusy(null))
  }

  const keep = (site: string) => {
    const on = !kept.has(site)
    const mark = (marks: ReadonlySet<string>, to: boolean) => new Set(to ? [...marks, site] : [...marks].filter((each) => each !== site))
    setKept((now) => mark(now, on))
    setRefused(null)
    const sent = marking.current.then(() => source.keep(site, on))
    marking.current = sent.catch((error: unknown) => {
      setKept((now) => mark(now, !on))
      setRefused(noticeOf(error))
    })
  }

  const note = list === null ? ' ' : list.machine === null ? text.noteApp : text.note(list.machine)
  return (
    <>
      <ListWindow
        className="site-logins"
        title={text.title}
        note={note}
        find={text.find}
        search={search}
        onSearch={(next) => {
          setSearch(next)
          setPage(0)
        }}
        notes={
          <>
            {failed !== null && (
              <Band
                tone="error"
                className="site-logins__band"
                action={
                  <>
                    <button type="button" className="button button--small" onClick={() => setAttempt((now) => now + 1)}>
                      {t.common.retry}
                    </button>
                    {/* The window goes with the press: the page it leads to is under it. */}
                    <span onClick={onClose}>
                      <NoticeFixButton project={project} notice={failed} />
                    </span>
                  </>
                }
              >
                <span role="alert">{say(failed)}</span>
              </Band>
            )}
            {refused !== null && !asking && (
              <Band
                tone="error"
                className="site-logins__band"
                action={
                  <button type="button" className="icon-button" aria-label={t.common.close} onClick={() => setRefused(null)}>
                    <CloseIcon />
                  </button>
                }
              >
                <span role="alert">{say(refused)}</span>
              </Band>
            )}
          </>
        }
        list={rows}
        foot={
          <>
            {found.length === 0 ? (
              <span />
            ) : shown.pages === 1 ? (
              <span role="status">{text.count(found.length)}</span>
            ) : (
              <Pager label={text.title} text={text.range(shown.from, shown.to, found.length)} page={shown.page} last={shown.page === shown.pages - 1} touch onPage={setPage} />
            )}
            <button type="button" className="button button--danger site-logins__all"disabled={leaving.length === 0 || busy !== null} onClick={() => setAsking(true)}>
              {marked === 0 ? text.all : text.allBut(marked)}
            </button>
          </>
        }
        onClose={onClose}
      >
        {failed === null && (
          <Loading busy={list === null} label={text.reading}>
            {sites.length === 0 && <p className="list-window__none">{text.empty}</p>}
            {sites.length > 0 && found.length === 0 && <p className="list-window__none">{text.none(search.trim())}</p>}
            <ul>
              {shown.items.map((row) => {
                const gone = out.has(row.site)
                return (
                  <li key={row.site} className="site-logins__row" data-out={gone || undefined}>
                    <span className="site-logins__site" title={`${row.site}: ${row.addresses.join(', ')}`}>
                      <WebPageIcon />
                      <span className="site-logins__name">{row.site}</span>
                    </span>
                    <span className="site-logins__when">{gone ? text.out : when(row)}</span>
                    <button type="button" className="icon-button site-logins__keep"aria-label={text.keep(row.site)} title={text.keep(row.site)} aria-pressed={kept.has(row.site)} disabled={gone} onClick={() => keep(row.site)}>
                      {kept.has(row.site) ? <LockIcon /> : <LockOpenIcon />}
                    </button>
                    <button type="button" className="button button--small site-logins__out" aria-label={text.signOutOf(row.site)} aria-busy={busy === row.site || undefined} disabled={gone || (busy !== null && busy !== row.site)} onClick={() => busy === null && signOut(row.site, [row.site])}>
                      {text.signOut}
                    </button>
                  </li>
                )
              })}
            </ul>
          </Loading>
        )}
      </ListWindow>
      {asking && (
        <ConfirmDialog
          title={text.confirm(leaving.length)}
          question={text.confirmText}
          confirm={text.signOut}
          cancel={t.common.cancel}
          busy={busy === ALL}
          {...(refused !== null && { failure: say(refused) })}
          onConfirm={() => signOut(null, leaving)}
          onClose={() => {
            setAsking(false)
            setRefused(null)
          }}
        />
      )}
    </>
  )
}

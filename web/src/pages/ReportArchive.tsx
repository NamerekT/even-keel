import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { noticeOf, type Notice } from '../../../src/notice/notice.js'
import { REPORT_KINDS, type ReportKind, type ReportPage, type ReportRow } from '../../../src/reports/model.js'
import type { EvenKeelState } from '../../../src/state.js'
import { reportTexts } from '../i18n/report-texts.js'
import { useLive } from '../live/context.js'
import { projectLabel } from '../state.js'
import { Segmented } from '../stats/common.js'
import { Loading } from '../ui/Loader.js'
import type { ReportAddress } from './reportAddress.js'
import { ReportDialog } from './ReportDialog.js'
import { ReportRows } from './ReportRows.js'
import { ReadFailure } from './ReadFailure.js'
import './settings.css'

/** How long the typing must stand before it is searched for. */
const TYPED_MS = 250
/** The next rows are read once the end of the shown ones is this near, px. */
const NEAR = 300

interface Found {
  rows: ReportRow[]
  next: string | null
}

/** Every report of a project, found by a date or a task's key; more rows come as the list is scrolled. */
export function ReportArchive({ state, project, address }: { state: EvenKeelState; project: string; address: ReportAddress }) {
  const text = reportTexts()
  const { read, onReports } = useLive()
  const body = useRef<HTMLDivElement>(null)
  const [typed, setTyped] = useState('')
  const [find, setFind] = useState('')
  const [kind, setKind] = useState<ReportKind | 'all'>('all')
  const [found, setFound] = useState<Found | null>(null)
  const [error, setError] = useState<Notice | null>(null)
  const [version, setVersion] = useState(0)
  // A read of an older question must not land over a newer one.
  const question = useRef(0)
  const reading = useRef(false)

  useEffect(() => {
    const timer = setTimeout(() => setFind(typed.trim()), TYPED_MS)
    return () => clearTimeout(timer)
  }, [typed])

  const ask = (after: string | null) => {
    const asked = after === null ? ++question.current : question.current
    reading.current = true
    read<ReportPage>('reports/page', { project, find, kind: kind === 'all' ? null : kind, after }).then(
      ({ rows, next }) => {
        if (asked !== question.current) return
        reading.current = false
        setError(null)
        setFound((before) => ({ rows: after === null || before === null ? rows : [...before.rows, ...rows], next }))
      },
      (reason: unknown) => {
        if (asked !== question.current) return
        reading.current = false
        setError(noticeOf(reason))
      },
    )
  }
  useEffect(() => {
    ask(null)
    return () => {
      question.current++
    }
  }, [project, find, kind, version])
  // A new report stands on top of the first page; rows scrolled far down are not taken away for it.
  useEffect(() => onReports(() => (body.current?.scrollTop ?? 0) < NEAR && setVersion((count) => count + 1)), [onReports])

  const more = () => {
    const box = body.current
    if (box === null || found === null || found.next === null || reading.current || error !== null) return
    if (box.scrollHeight - box.scrollTop - box.clientHeight < NEAR) ask(found.next)
  }
  useLayoutEffect(more, [found])
  useLayoutEffect(() => {
    if (body.current !== null) body.current.scrollTop = 0
  }, [find, kind])

  return (
    <ReportDialog
      title={text.titleOf(projectLabel(state, project))}
      body={body}
      onScroll={more}
      strip={
        <div className="report-find">
          <input className="settings__text report-find__field" type="search" autoComplete="off" spellCheck={false} aria-label={text.find} placeholder={text.find} value={typed} onChange={(event) => setTyped(event.target.value)} />
          <Segmented label={text.kindsLabel} options={(['all', ...REPORT_KINDS] as const).map((each) => [each, text.kinds[each]])} value={kind} onChange={setKind} />
        </div>
      }
      foot={
        <button type="button" className="button" onClick={() => address.showSettings(project)}>
          {text.settings}
        </button>
      }
      onClose={address.close}
    >
      {error !== null && <ReadFailure error={error} onRetry={() => (found?.next == null ? setVersion((count) => count + 1) : ask(found.next))} />}
      <Loading busy={found === null && error === null} label={text.reading} fit="fill">
        {found !== null && (found.rows.length === 0 ? <p className="report-empty">{find === '' && kind === 'all' ? text.noneYet : text.nothing}</p> : <ReportRows rows={found.rows} months onOpen={address.open} />)}
        {found !== null && found.next !== null && (
          <div className="report-row" role="status" aria-label={text.reading}>
            <span className="skeleton__block report-rows__bone" />
          </div>
        )}
      </Loading>
    </ReportDialog>
  )
}

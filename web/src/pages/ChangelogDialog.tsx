import { useEffect, useId, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { diffSection, type DiffLine } from '../../../src/changelog/diff.js'
import type { AccountEntry } from '../../../src/account/model.js'
import { noticeOf, type Notice } from '../../../src/notice/notice.js'
import type { TokenTotals } from '../../../src/sessions/transcript.js'
import type { ChangelogSpend, ChangelogSpent, ChangelogView } from '../../../src/state.js'
import { sinceWritten, unaccounted } from '../changelog.js'
import { formatElapsed, formatMoment, formatTokens } from '../format.js'
import { say, t } from '../i18n/index.js'
import { accountName } from '../accountName.js'
import { useLive } from '../live/context.js'
import { whilePressed } from '../live/press.js'
import { Segmented } from '../stats/common.js'
import { formatUsd } from '../stats/format.js'
import { shortModel } from '../ui/modelLabel.js'
import { useBackdropClose } from '../ui/backdrop.js'
import { NoticeFixButton } from './FixButtons.js'
import { DiffLines } from '../ui/DiffLines.js'
import { ChangelogIcon, CloseIcon } from '../ui/icons.js'
import { Loading } from '../ui/Loader.js'
import { SessionMarkdown } from '../ui/SessionMarkdown.js'
import { TipFacts } from '../ui/TipFacts.js'
import { Tipped } from '../ui/Tipped.js'
import '../stats/overview.css'
import '../tools/addPackage.css'
import './changelog.css'

const COPIED_MS = 2000
const SHORT_COMMIT = 7

type Op = 'open' | 'draft' | 'again' | 'add' | 'edit' | 'write'

/** How the section shows: rendered, or its Markdown with the version's changes marked. One choice for every milestone. */
type Look = 'preview' | 'markdown'
const LOOK_KEY = 'even-keel.changelog.look'

function storedLook(): Look {
  try {
    return localStorage.getItem(LOOK_KEY) === 'markdown' ? 'markdown' : 'preview'
  } catch {
    return 'preview'
  }
}

/**
 * The milestone head's button: opens the changelog draft of the milestone; next to it, the done tasks closed since it was
 * written. None for a project without git: its folder has no branch to commit the file to, and its tasks change no code.
 */
export function ChangelogButton({ project, milestone }: { project: string; milestone: string }) {
  const { state } = useLive()
  const [open, setOpen] = useState(false)
  if (state?.config.projects[project]?.git === false) return null
  const since = state === null ? null : sinceWritten(state, project, milestone)
  return (
    <>
      {since !== null && since > 0 && (
        <Tipped tip={t.changelog.sinceTip} inline focusable className="chain__changelog-since">
          {t.changelog.since(since)}
        </Tipped>
      )}
      <Tipped tip={t.changelog.button} inline>
        <button type="button" className="chain__changelog" aria-label={t.changelog.button} onClick={() => setOpen(true)}>
          <ChangelogIcon />
        </button>
      </Tipped>
      {open && createPortal(<ChangelogDialog project={project} milestone={milestone} onClose={() => setOpen(false)} />, document.body)}
    </>
  )
}

interface DialogProps {
  project: string
  milestone: string
  onClose: () => void
}

/**
 * The milestone's changelog section: its newest version with what it changed marked, an edit in words, adding the
 * tasks closed since, writing it again, copying it and writing it to the file with a commit.
 */
function ChangelogDialog({ project, milestone, onClose }: DialogProps) {
  const { query, state } = useLive()
  const dialog = useRef<HTMLDialogElement>(null)
  const backdrop = useBackdropClose(dialog, onClose)
  const title = useId()
  const [view, setView] = useState<ChangelogView | null>(null)
  const [failure, setFailure] = useState<Notice | null>(null)
  const [busy, setBusy] = useState<Op | null>(null)
  const [copied, setCopied] = useState(false)
  const [instruction, setInstruction] = useState('')
  const [look, setLook] = useState<Look>(storedLook)
  const alive = useRef(true)

  const pickLook = (next: Look) => {
    setLook(next)
    try {
      localStorage.setItem(LOOK_KEY, next)
    } catch {
      // A browser that keeps no storage keeps the choice until the dialog closes.
    }
  }

  const run = async (op: Op) => {
    setBusy(op)
    setFailure(null)
    try {
      const answer = await query<ChangelogView>(`changelog/${op}`, { project, milestone, ...(op === 'edit' ? { instruction } : {}) })
      if (!alive.current) return
      setView(answer)
      if (op === 'edit') setInstruction('')
    } catch (error) {
      if (alive.current) setFailure(noticeOf(error))
    } finally {
      if (alive.current) setBusy(null)
    }
  }
  // Not in `run`: "open" runs as the dialog opens, within the press of the button that opened it.
  const press = (op: Op) => whilePressed(() => run(op))

  useEffect(() => {
    alive.current = true
    if (dialog.current?.open === false) dialog.current.showModal()
    void run('open')
    return () => {
      alive.current = false
    }
  }, [])

  useEffect(() => {
    if (!copied) return
    const timer = window.setTimeout(() => setCopied(false), COPIED_MS)
    return () => window.clearTimeout(timer)
  }, [copied])

  const version = view?.version ?? null
  const start = view?.start ?? null
  // A released milestone shows the section the file has under its tag: the version may be an old draft renamed since.
  const frozen = view?.frozen ?? null
  const text = frozen !== null ? frozen.section : (version?.text ?? start?.section ?? null)
  const missing = version === null || state === null ? 0 : unaccounted(state.tasks, project, milestone, version.tasks).length
  const idle = busy === null
  const nothingDone = version === null && start?.done === 0

  const copy = async () => {
    if (text === null) return
    try {
      await navigator.clipboard.writeText(text)
    } catch {
      // Plain HTTP from another host has no clipboard API: copy the old way, from a field inside the modal dialog.
      const area = document.createElement('textarea')
      area.value = text
      dialog.current?.append(area)
      area.select()
      document.execCommand('copy')
      area.remove()
    }
    setCopied(true)
  }

  return (
    <dialog
      ref={dialog}
      className="add-package changelog"
      aria-labelledby={title}
      onCancel={(event) => {
        event.preventDefault()
        onClose()
      }}
      {...backdrop}
    >
      <div className="add-package__frame">
        <header className="add-package__head">
          <h2 id={title} className="add-package__title changelog__title">
            {t.changelog.title}
            <span className="tag">{milestone}</span>
          </h2>
          <button type="button" className="panel__close" aria-label={t.packages.close} onClick={onClose}>
            <CloseIcon />
          </button>
        </header>
        <div className="add-package__body changelog__body">
          <Loading
            busy={busy !== null && busy !== 'write'}
            label={busy === 'open' ? t.changelog.opening : busy === 'draft' || busy === 'again' ? t.changelog.writing : t.changelog.working}
            fit="fill"
          >
            {view !== null && (version !== null || start !== null) && (
              <>
                <p className="changelog__counts">
                  {version !== null ? t.changelog.counts(version.tasks.length, version.open) : t.changelog.startCounts(start!.done, start!.open)}
                </p>
                {view.released !== null && <p className="changelog__counts">{t.changelog.released(view.released)}</p>}
                <div className="changelog__status">
                  <span className="changelog__at">
                    {frozen !== null
                      ? frozen.section === null
                        ? t.changelog.releasedGone(view.file)
                        : t.changelog.releasedIn(view.file)
                      : version === null
                      ? start?.section === null
                        ? t.changelog.noSection(view.file)
                        : t.changelog.inFile(view.file)
                      : version.written === null
                        ? t.changelog.at(version.number, formatMoment(version.at, new Date()))
                        : t.changelog.written(view.file, version.written.commit.slice(0, SHORT_COMMIT))}
                  </span>
                  {text !== null && (
                    <Segmented
                      label={t.changelog.look}
                      options={[
                        ['preview', t.changelog.preview],
                        ['markdown', t.changelog.markdown],
                      ]}
                      value={look}
                      onChange={pickLook}
                    />
                  )}
                </div>
                {frozen === null && version?.instruction != null && <p className="changelog__instruction">{t.changelog.instruction(version.instruction)}</p>}
                {text === null ? (
                  <div className="changelog__text changelog__none">
                    {frozen !== null ? t.changelog.releasedNone(view.released ?? '') : t.changelog.none(start?.done ?? 0)}
                  </div>
                ) : look === 'preview' ? (
                  <div className="changelog__text changelog__preview" role="document" aria-label={t.changelog.section(milestone)} tabIndex={0}>
                    <SessionMarkdown text={text} />
                  </div>
                ) : (
                  <Section lines={diffSection(frozen !== null ? text : (version?.base ?? null), text)} label={t.changelog.section(milestone)} />
                )}
                {version !== null && frozen === null && (
                  <textarea
                    className="changelog__edit"
                    rows={2}
                    value={instruction}
                    placeholder={t.changelog.editHint}
                    aria-label={t.changelog.edit}
                    disabled={!idle}
                    onChange={(event) => setInstruction(event.target.value)}
                    onKeyDown={(event) => {
                      if (event.key !== 'Enter' || event.shiftKey || event.nativeEvent.isComposing) return
                      event.preventDefault()
                      if (instruction.trim() !== '') void run('edit')
                    }}
                  />
                )}
              </>
            )}
          </Loading>
        </div>
        {failure !== null && (
          <p role="alert" className="notice notice--error add-package__failure">
            {say(failure)}{' '}
            {/* The fix leads to the project's settings under this dialog: the click closes it on its way up. */}
            <span onClick={onClose}>
              <NoticeFixButton project={project} notice={failure} />
            </span>
          </p>
        )}
        <footer className="add-package__foot changelog__foot">
          {view === null && busy === 'open' ? null : version === null ? (
            <>
              {nothingDone && <span className="changelog__reason">{t.changelog.noDone}</span>}
              <span className="add-package__spacer" />
              <button
                type="button"
                className="button button--primary"
                disabled={!idle}
                aria-disabled={nothingDone || undefined}
                aria-busy={busy === 'draft'}
                onClick={() => {
                  if (!nothingDone) void press('draft')
                }}
              >
                {t.changelog.draft}
              </button>
            </>
          ) : (
            <>
              {view !== null && (version.spend !== null || view.spent.turns > 0) && (
                <Spend spend={version.spend} spent={view.spent} accounts={state?.account.accounts ?? []} />
              )}
              <span className="add-package__spacer" />
              {missing > 0 && (
                <Tipped tip={frozen !== null ? t.changelog.addFrozenTip : t.changelog.addTip} inline>
                  <button type="button" className="button" disabled={!idle} onClick={() => void press('add')}>
                    {t.changelog.add(missing)}
                  </button>
                </Tipped>
              )}
              {frozen === null && (
                <button type="button" className="button" disabled={!idle} onClick={() => void press('again')}>
                  {t.changelog.again}
                </button>
              )}
              {text !== null && (
                <button type="button" className="button" disabled={!idle} onClick={() => void copy()}>
                  {copied ? t.changelog.copied : t.changelog.copy}
                </button>
              )}
              {frozen === null && (
                <Tipped tip={t.changelog.writeTip(view?.file ?? '')} inline off={view === null}>
                  <button
                    type="button"
                    className="button button--primary"
                    disabled={version.written !== null || !idle}
                    aria-busy={busy === 'write'}
                    onClick={() => void press('write')}
                  >
                    {t.changelog.write}
                  </button>
                </Tipped>
              )}
            </>
          )}
        </footer>
      </div>
    </dialog>
  )
}

const allTokens = (tokens: TokenTotals) => tokens.input + tokens.output + tokens.cacheRead + tokens.cacheWrite

/** A cost, or the tokens where the agent counts none (Codex). */
const costText = (cost: number | null, tokens: TokenTotals) => (cost !== null ? formatUsd(cost) : t.changelog.tokens(formatTokens(allTokens(tokens))))

/**
 * What the version's turn cost and, past one turn, the milestone's all together; pointed at, whose limits or credit
 * paid it, the model, the tokens by kind and the time.
 */
function Spend({ spend, spent, accounts }: { spend: ChangelogSpend | null; spent: ChangelogSpent; accounts: AccountEntry[] }) {
  const entry = spend === null ? undefined : accounts.find((each) => each.key === spend.account)
  const total = spent.unpriced === spent.turns ? costText(null, spent.tokens) : formatUsd(spent.cost)
  const parts = [spend === null ? '' : costText(spend.cost, spend.tokens), spent.turns > 1 || spend === null ? t.changelog.spentAll(total) : ''].filter((part) => part !== '')
  const tip = (
    <>
      {spend !== null && (
        <>
          <TipFacts
            rows={[
              [t.changelog.spendAccount, entry === undefined ? spend.account : accountName(entry, accounts)],
              spend.model === null ? null : [t.changelog.spendModel, shortModel(spend.model).name],
              [t.changelog.spendTime, formatElapsed(spend.durationMs)],
            ]}
          />
          <span>{t.changelog.tokensDetail(formatTokens(spend.tokens.input), formatTokens(spend.tokens.output), formatTokens(spend.tokens.cacheRead), formatTokens(spend.tokens.cacheWrite))}</span>
          <span>{entry?.apiKey === true ? t.changelog.paidByKey : spend.cost === null ? t.changelog.paidByLimitsNoCost : t.changelog.paidByLimits}</span>
        </>
      )}
      {spent.turns > 0 && <span>{t.changelog.spentTotal(spent.turns, total, spent.unpriced === spent.turns ? 0 : spent.unpriced)}</span>}
      <span className="tip__muted">{t.changelog.notInStats}</span>
    </>
  )
  return (
    <Tipped tip={tip} inline focusable align="start" className="changelog__spend">
      {parts.map((part) => (
        <span key={part} className="changelog__spend-part">
          {part}
        </span>
      ))}
    </Tipped>
  )
}

/** The section, line by line: added lines green, removed ones struck through, a changed line with its replaced words marked. */
function Section({ lines, label }: { lines: DiffLine[]; label: string }) {
  return (
    <div className="changelog__text" role="document" aria-label={label} tabIndex={0}>
      <DiffLines lines={lines} />
    </div>
  )
}

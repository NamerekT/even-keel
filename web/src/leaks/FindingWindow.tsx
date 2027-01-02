import { useEffect, useId, useRef, useState, type ReactNode } from 'react'
import { useNavigate } from 'react-router'
import type { LeaksQuery, LoadKind } from '../../../src/stats/leaks.js'
import { t } from '../i18n/index.js'
import type { Sub } from '../i18n/leaks-window-ru.js'
import { projectPath } from '../projectLookup.js'
import { promptCopied } from '../promptCopied.js'
import { useBackdropClose } from '../ui/backdrop.js'
import { Band } from '../ui/blocks.js'
import { FoldBody } from '../ui/Fold.js'
import { ChevronIcon, CloseIcon, PrevIcon } from '../ui/icons.js'
import { ListFoot } from '../ui/ListFoot.js'
import { usePageSize } from '../ui/pageSize.js'
import { portionOf, stepsShowing } from '../ui/portion.js'
import { canCopy } from '../ui/useCopied.js'
import { FindingInside } from './FindingInside.js'
import type { Item } from './items.js'
import { KeptReads } from './keptRead.js'
import { SessionChat } from './SessionChat.js'
import type { ChatOf } from './TaskLink.js'
import '../tools/addPackage.css'
import './finding.css'

interface Props {
  title: string
  /** The project's label and its id. */
  label: string
  project: string
  sub: Sub
  why: string
  todo: readonly string[]
  /** Under the advice: what Even Keel does not touch. */
  own: string
  items: readonly Item[]
  /** The page's query, for the rows whose inside is read as they are opened. */
  query?: LeaksQuery
  /** How many the finding counted, the listed ones included. */
  total: number
  /** The row picked at first; none — the first. */
  first?: string
  prompt: string
  taskTip?: string
  /** What a person chose for a row, on its line of the list. */
  chosen?: (item: Item) => string | null
  /** Under the picked row's blocks. */
  extra?: (item: Item) => ReactNode
  /** The window's own primary button: the prompt's is then a secondary one. */
  action?: ReactNode
  onUnused?: (load: LoadKind) => void
  onNorm: () => void
  onClose: () => void
}

/**
 * The window of a finding (BTN-2522): its rows at the left, what is inside the picked one at the right, a phone's one
 * at a time. Its height is constant and both sides keep the room of a scrollbar, so picking a row moves nothing. A chat
 * opened from it stands beside the dialog, not in it: closing the chat never reaches the dialog.
 */
export function FindingWindow(props: Props) {
  const { title, label, project, sub, items, prompt, action, onNorm, onClose } = props
  const dialog = useRef<HTMLDialogElement>(null)
  const backdrop = useBackdropClose(dialog, onClose)
  const heading = useId()
  const why = useId()
  const navigate = useNavigate()
  const [chat, setChat] = useState<ChatOf | null>(null)
  const [advised, setAdvised] = useState(items.length === 0)
  const [byHand, setByHand] = useState(false)
  const here = useRef(true)
  const [reads] = useState(() => new Map<string, unknown>())

  useEffect(() => {
    here.current = true
    if (dialog.current?.open === false) dialog.current.showModal()
    return () => {
      here.current = false
    }
  }, [])

  const goToProject = () => {
    onClose()
    void navigate(projectPath(project))
  }
  const copy = () => {
    if (!canCopy()) return setByHand(true)
    navigator.clipboard.writeText(prompt).then(
      () => {
        if (!here.current) return
        promptCopied.show()
        goToProject()
      },
      () => here.current && setByHand(true),
    )
  }

  return (
    <>
      <dialog
        ref={dialog}
        className="add-package finding"
        aria-labelledby={heading}
        onCancel={(event) => {
          event.preventDefault()
          onClose()
        }}
        {...backdrop}
      >
        <div className="finding__frame">
          <header className="finding__top">
            <div className="finding__titles">
              <div className="finding__title">
                <h2 id={heading} className="add-package__title">
                  {title}
                </h2>
                <span className="tag">{label}</span>
              </div>
              <p className="finding__sub">
                <strong>{sub[0]}</strong>
                {sub[1]}
              </p>
            </div>
            <button type="button" className="panel__close" aria-label={t.common.close} onClick={onClose}>
              <CloseIcon />
            </button>
          </header>
          <KeptReads.Provider value={reads}>{byHand ? <ByHand prompt={prompt} /> : <Body {...props} onChat={setChat} />}</KeptReads.Provider>
          {!byHand && (
            <FoldBody open={advised} className="finding__advice">
              <div id={why} className="finding__why">
                <p>{props.why}</p>
                <ul>
                  {props.todo.map((line) => (
                    <li key={line}>{line}</li>
                  ))}
                </ul>
                <p className="finding__own">{props.own}</p>
              </div>
            </FoldBody>
          )}
          {byHand ? (
            <footer className="finding__foot">
              <button type="button" className="button" onClick={() => setByHand(false)}>
                {t.leaks.window.byHand.back}
              </button>
              <span className="add-package__spacer" />
              <button type="button" className="button button--primary finding__copy" onClick={goToProject}>
                {t.leaks.window.byHand.go}
              </button>
            </footer>
          ) : (
            <footer className="finding__foot">
              <button type="button" className="button finding__turn" aria-expanded={advised} aria-controls={why} onClick={() => setAdvised(!advised)}>
                <span className="finding__long">{t.leaks.window.why}</span>
                <span className="finding__short">{t.leaks.window.whyShort}</span>
                <ChevronIcon />
              </button>
              <button type="button" className="button finding__norm" onClick={onNorm}>
                {t.leaks.advice.changeNorm}
              </button>
              <span className="add-package__spacer" />
              <button type="button" className={action === undefined ? 'button button--primary finding__copy' : 'button finding__copy'} onClick={copy}>
                {t.leaks.window.copy}
              </button>
              {action}
            </footer>
          )}
        </div>
      </dialog>
      {chat !== null && <SessionChat of={chat} onClose={() => setChat(null)} />}
    </>
  )
}

/** The rows and what is inside the picked one. */
function Body({ items, query, total, first, project, taskTip, chosen, extra, onUnused = () => {}, onChat }: Props & { onChat: (of: ChatOf) => void }) {
  const [picked, setPicked] = useState(first ?? items[0]?.key)
  const portion = usePageSize()
  const [steps, setSteps] = useState(() => stepsShowing(items.findIndex((item) => item.key === first), portion))
  // A phone shows one side at a time, the list first; a row named by the caller opens at once.
  const [inside, setInside] = useState(first !== undefined)
  const back = useRef<HTMLButtonElement>(null)
  const item = items.find((each) => each.key === picked) ?? items[0]
  const page = portionOf(items.length, steps, portion)

  useEffect(() => {
    if (inside) back.current?.focus({ preventScroll: true })
  }, [inside])

  if (item === undefined) return <div className="finding__body finding__body--empty">{t.leaks.window.empty}</div>
  return (
    <div className="finding__body" data-inside={inside}>
      <nav className="finding__list" aria-label={t.leaks.window.list}>
        {items.slice(0, page.shown).map((each, index) => (
          <Row
            key={each.key}
            item={each}
            heading={each.group !== undefined && each.group !== items[index - 1]?.group ? each.group : null}
            current={each === item}
            chosen={chosen?.(each) ?? null}
            onPick={() => {
              setPicked(each.key)
              setInside(true)
            }}
          />
        ))}
        <ListFoot
          className="finding__paging"
          shown={page.shown}
          next={page.next}
          collapsible={page.collapsible}
          tip={t.listFoot.hidden(items.length - page.shown)}
          onMore={() => setSteps(steps + 1)}
          onCollapse={() => setSteps(0)}
        />
        {page.next === 0 && total > items.length && <p className="finding__beyond">{t.leaks.window.beyond(total - items.length)}</p>}
      </nav>
      <div key={item.key} className="finding__inside">
        <FindingInside
          item={item}
          query={query ?? null}
          project={project}
          taskTip={taskTip}
          onChat={onChat}
          onUnused={onUnused}
          back={
            <button ref={back} type="button" className="icon-button finding__back" aria-label={t.leaks.window.back} title={t.leaks.window.back} onClick={() => setInside(false)}>
              <PrevIcon />
            </button>
          }
        >
          {extra?.(item)}
        </FindingInside>
      </div>
    </div>
  )
}

function Row({ item, heading, current, chosen, onPick }: { item: Item; heading: string | null; current: boolean; chosen: string | null; onPick: () => void }) {
  return (
    <>
      {heading !== null && <h3 className="finding__group">{heading}</h3>}
      <button type="button" className="finding__row" aria-current={current} title={item.place === '' ? item.name : `${item.place}\n${item.name}`} onClick={onPick}>
        <span className={item.code === true ? 'finding__cut finding__code' : 'finding__cut'}>{item.name}</span>
        <span className="finding__value">{item.value}</span>
        <span className="finding__more-of">
          <span className="finding__cut">{item.place}</span>
          {chosen !== null && <span className="finding__chosen">{chosen}</span>}
        </span>
      </button>
    </>
  )
}

/** The browser gave no clipboard: the prompt itself, selected and ready to be copied. */
function ByHand({ prompt }: { prompt: string }) {
  const text = useRef<HTMLTextAreaElement>(null)
  useEffect(() => {
    text.current?.focus()
    text.current?.select()
  }, [])
  return (
    <div className="finding__hand">
      <Band tone="warn">{t.leaks.window.byHand.text}</Band>
      <textarea ref={text} className="add-package__input add-package__input--mono finding__prompt" readOnly aria-label={t.leaks.window.byHand.label} value={prompt} />
    </div>
  )
}

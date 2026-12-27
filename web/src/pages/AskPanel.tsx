import { Fold, FoldBody, FoldToggle } from '../ui/Fold.js'
import { ChevronIcon, PencilIcon, SendIcon } from '../ui/icons.js'
import { useId, useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { flushSync } from 'react-dom'
import { chosenLabels, joinLabels, otherAnswer, type Ask, type AskAnswers, type AskQuestion } from '../../../src/sessions/ask.js'
import { NO_PICK, chooseLabel, pickAnswer, pickedCount, shownPreview, tapOption, toggleOther, typeFreeOther, typeOther, type Pick } from './askPick.js'
import { t } from '../i18n/index.js'
import { useCoarsePointer } from '../layout/useCoarsePointer.js'
import { useNarrow } from '../layout/useNarrow.js'
import { sendsReply } from './chatKeys.js'
import './ask.css'

interface PanelProps {
  ask: Ask
  picks: Pick[]
  disabled: boolean
  /** The reply can go: the last question's button submits the form. */
  ready: boolean
  onPick: (index: number, pick: Pick) => void
  /** Skip on the last question left every question unanswered: the card goes and the chat's field comes back. */
  onSkip: () => void
}

/**
 * The open `AskUserQuestion` as one card: a question at a time with arrows between them, radios or checkboxes, "Other"
 * with its field, the chosen option's preview under it; Skip and Next, Submit on the last question. While it is open the
 * chat's field is hidden (BTN-1949): words of one's own go through "Other". On a phone it is the Claude app's card
 * (BTN-1962): a numbered option of a single choice answers at a tap, "Other" is an open field at the bottom.
 */
export function AskPanel({ ask, picks, disabled, ready, onPick, onSkip }: PanelProps) {
  const coarsePointer = useCoarsePointer()
  const phone = useNarrow()
  const [tab, setTab] = useState(0)
  const count = ask.questions.length
  const index = Math.min(tab, count - 1)
  const last = index === count - 1
  const question = ask.questions[index]!
  const pick = picks[index] ?? NO_PICK
  const name = `ask-${ask.id}-${index}`
  const answered = pickAnswer(question, pick) !== ''
  // A single choice on a phone: numbered options, and "Other" as an open field under them, not an option of its own.
  const free = phone && !question.multiSelect

  const scroll = useRef<HTMLDivElement>(null)
  useLayoutEffect(() => {
    if (scroll.current !== null) scroll.current.scrollTop = 0
  }, [index])

  const choose = (label: string, on: boolean) => onPick(index, chooseLabel(question, pick, label, on))
  const advance = (form: HTMLFormElement | null) => {
    if (!last) setTab(index + 1)
    else if (ready) form?.requestSubmit()
  }
  // A tap that answers: the pick must be in the form's state before the last question submits it.
  const tap = (label: string, form: HTMLFormElement | null) => {
    const { pick: next, step } = tapOption(question, pick, label, index, count)
    if (step === 'submit') {
      flushSync(() => onPick(index, next))
      form?.requestSubmit()
      return
    }
    onPick(index, next)
    if (step === 'next') setTab(index + 1)
  }
  const skip = () => {
    onPick(index, NO_PICK)
    if (!last) setTab(index + 1)
    else if (ask.questions.every((each, at) => at === index || pickAnswer(each, picks[at] ?? NO_PICK) === '')) onSkip()
  }
  const skipButton = (
    <button type="button" className="button ask__skip" disabled={disabled} onClick={skip}>
      {t.session.chat.skip}
    </button>
  )
  const go = (
    <button
      type="button"
      className="ask__go"
      aria-label={last ? t.session.chat.submit : t.session.chat.next}
      disabled={disabled || !answered || (last && !ready)}
      onClick={(event) => advance(event.currentTarget.form)}
    >
      <SendIcon />
    </button>
  )
  const typedFree = free && pick.otherOn

  return (
    <div className={`ask${disabled ? ' ask--off' : ''}${phone ? ' ask--phone' : ''}`}>
      {/* The question and its options scroll as one (EKR-117); Skip and Next stay under them. */}
      <div className="ask__scroll" ref={scroll}>
        <fieldset
          className="ask__fields"
          disabled={disabled}
          onKeyDown={(event) => {
            // A radio or checkbox must not trigger the form's implicit submission.
            if (event.key === 'Enter' && event.target instanceof HTMLInputElement && ['radio', 'checkbox'].includes(event.target.type)) {
              event.preventDefault()
            }
          }}
        >
          {/* The first legend: its switcher stays live while the fieldset is disabled, so the other questions can still be read. */}
          <legend className="ask__head">
            {count > 1 && (
              <span className="ask__pager turn-strip">
                <button type="button" className="ask__step" aria-label={t.session.chat.previous} disabled={index === 0} onClick={() => setTab(index - 1)}>
                  <ChevronIcon />
                </button>
                <span className="ask__position">{t.session.chat.of(index + 1, count)}</span>
                <button type="button" className="ask__step ask__step--next" aria-label={t.session.chat.nextQuestion} disabled={last} onClick={() => setTab(index + 1)}>
                  <ChevronIcon />
                </button>
              </span>
            )}
            <span className="ask__question">{question.question}</span>
          </legend>
          <ul className={`ask__options${typedFree ? ' ask__options--dim' : ''}`}>
            {question.options.map((option, at) => {
              const chosen = pick.labels.includes(option.label)
              const preview = shownPreview(option, pick)
              const body: ReactNode = (
                <>
                  <span className="ask__label">{option.label}</span>
                  {option.description !== '' && <span className="ask__description">{option.description}</span>}
                  {preview !== undefined && <pre className="ask__preview">{preview}</pre>}
                </>
              )
              return (
                <li key={option.label}>
                  {free ? (
                    <button type="button" className="ask__option ask__option--tap" aria-pressed={chosen} onClick={(event) => tap(option.label, event.currentTarget.form)}>
                      <span className="ask__number" aria-hidden="true">
                        {at + 1}
                      </span>
                      <span className="ask__text">{body}</span>
                    </button>
                  ) : (
                    <label className="ask__option">
                      <input
                        type={question.multiSelect ? 'checkbox' : 'radio'}
                        name={name}
                        checked={chosen}
                        onChange={(event) => choose(option.label, event.target.checked)}
                      />
                      {body}
                    </label>
                  )}
                </li>
              )
            })}
            {!free && (
              <li>
                <label className="ask__option">
                  <input type={question.multiSelect ? 'checkbox' : 'radio'} name={name} checked={pick.otherOn} onChange={(event) => onPick(index, toggleOther(question, pick, event.target.checked))} />
                  <span className="ask__label">{t.session.chat.other}</span>
                </label>
                {pick.otherOn && (
                  <textarea
                    className="ask__other"
                    rows={2}
                    value={pick.other}
                    placeholder={t.session.chat.otherPlaceholder}
                    autoFocus
                    onChange={(event) => onPick(index, typeOther(pick, event.target.value))}
                    onKeyDown={(event) => {
                      if (!sendsReply(event.nativeEvent, coarsePointer)) return
                      event.preventDefault()
                      advance(event.currentTarget.form)
                    }}
                  />
                )}
              </li>
            )}
          </ul>
        </fieldset>
      </div>
      {free && (
        <div className={`ask__free${typedFree ? ' ask__free--typed' : ''}`}>
          <span className="ask__pencil" aria-hidden="true">
            <PencilIcon />
          </span>
          <textarea
            className="ask__free-field"
            rows={1}
            value={pick.otherOn ? pick.other : ''}
            placeholder={t.session.chat.other}
            aria-label={t.session.chat.otherPlaceholder}
            disabled={disabled}
            onChange={(event) => onPick(index, typeFreeOther(pick, event.target.value))}
            onKeyDown={(event) => {
              if (!sendsReply(event.nativeEvent, coarsePointer)) return
              event.preventDefault()
              advance(event.currentTarget.form)
            }}
          />
          {answered ? go : skipButton}
        </div>
      )}
      {phone && question.multiSelect && (
        <div className="ask__actions">
          <span className="ask__count">{t.session.chat.picked(pickedCount(pick))}</span>
          {skipButton}
          {go}
        </div>
      )}
      {!phone && (
        <div className="ask__actions">
          {skipButton}
          <button
            type="button"
            className={`button button--primary${answered ? '' : ' ask__next--quiet'}`}
            disabled={disabled || (last && !ready)}
            onClick={(event) => advance(event.currentTarget.form)}
          >
            {last ? t.session.chat.submit : t.session.chat.next}
            {!coarsePointer && <kbd className="ask__keys">↵</kbd>}
          </button>
        </div>
      )}
    </div>
  )
}

/** An answer as the user gave it: the "Other" text first, then the options it chose. */
function shownAnswer(question: AskQuestion, answer: string): string {
  const parts = [otherAnswer(question, answer), ...chosenLabels(question, answer)].filter((part) => part !== '')
  return parts.length === 0 ? answer : joinLabels(parts)
}

/**
 * The answers of one `AskUserQuestion` call: each question in bold, its answer under it, on the right as the user's own
 * message (BTN-1962). With the call in the transcript, the card opens to its options with the chosen ones marked.
 */
export function AnswerCard({ answers, ask }: { answers: AskAnswers; ask: Ask | undefined }) {
  const known = ask?.questions.filter((question) => answers[question.question] !== undefined) ?? []
  const rows =
    known.length > 0
      ? known.map((question) => ({ question: question.question, answer: shownAnswer(question, answers[question.question]!) }))
      : Object.entries(answers).map(([question, answer]) => ({ question, answer }))
  const list = rows.map((row) => (
    <span key={row.question} className="answer-card__row">
      <span className="answer-card__question">{row.question}</span>
      <span className="answer-card__answer">{row.answer}</span>
    </span>
  ))
  if (ask === undefined || known.length === 0) return <div className="answer-card">{list}</div>
  return (
    <Fold className="answer-card" summaryClassName="answer-card__summary" summary={<>{list}</>}>
      {() => (
        <>
          <AskCard ask={ask} answers={answers} />
        </>
      )}
    </Fold>
  )
}

/**
 * An `AskUserQuestion` without an answer in the feed (BTN-1962): one line as a folded call — "Asking: <header>", or the
 * count of its questions — that opens into the card. The open one is answered in the form under the feed, so the feed
 * holds no second copy of its options.
 */
export function AskLine({ ask, open }: { ask: Ask; open: boolean }) {
  const [shown, setShown] = useState(false)
  const id = useId()
  const first = ask.questions[0]
  const title = ask.questions.length > 1 || first === undefined ? t.session.chat.askingMany(ask.questions.length) : t.session.chat.asking(first.header || t.session.chat.question)
  return (
    <div className="tools">
      <div className="tools__head">
        <FoldToggle className="tools__toggle" aria-controls={id} aria-expanded={shown} onClick={() => setShown(!shown)}>
          <span className="tools__text">{title}</span>
        </FoldToggle>
      </div>
      <FoldBody id={id} open={shown}>
        <AskCard ask={ask} answers={open ? null : {}} />
      </FoldBody>
    </div>
  )
}

/** An `AskUserQuestion` in the transcript: once answered, the chosen options are marked and the rest dimmed. */
export function AskCard({ ask, answers }: { ask: Ask; answers: AskAnswers | null }) {
  return (
    <div className={`ask-card${answers === null ? ' ask-card--open' : ''}`}>
      {ask.questions.map((question) => {
        const answer = answers?.[question.question]
        const chosen = chosenLabels(question, answer)
        const other = otherAnswer(question, answer) || null
        return (
          <section key={question.question} className="ask-card__question">
            <h4 className="ask-card__head">
              <span className="ask-card__header">{question.header}</span>
              {question.question}
              {answers === null && <span className="ask-card__pending">{t.session.chat.pending}</span>}
            </h4>
            <ul className="ask-card__options">
              {question.options.map((option) => {
                const state = answers === null ? '' : chosen.includes(option.label) ? ' ask-card__option--chosen' : ' ask-card__option--dim'
                return (
                  <li key={option.label} className={`ask-card__option${state}`}>
                    <span className="ask-card__mark" aria-hidden="true">
                      {state.includes('chosen') ? '✓' : '·'}
                    </span>
                    <span className="ask__label">{option.label}</span>
                    {option.description !== '' && <span className="ask__description">{option.description}</span>}
                  </li>
                )
              })}
              {other !== null && (
                <li className="ask-card__option ask-card__option--chosen">
                  <span className="ask-card__mark" aria-hidden="true">
                    ✓
                  </span>
                  <span className="ask__label">
                    {t.session.chat.other}: {other}
                  </span>
                </li>
              )}
            </ul>
          </section>
        )
      })}
    </div>
  )
}

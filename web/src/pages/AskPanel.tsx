import { Fold } from '../ui/Fold.js'
import { ChevronIcon } from '../ui/icons.js'
import { useLayoutEffect, useRef, useState } from 'react'
import { chosenLabels, joinLabels, otherAnswer, type Ask, type AskAnswers, type AskQuestion } from '../../../src/sessions/ask.js'
import { NO_PICK, chooseLabel, pickAnswer, shownPreview, toggleOther, typeOther, type Pick } from './askPick.js'
import { t } from '../i18n/index.js'
import { useCoarsePointer } from '../layout/useCoarsePointer.js'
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
 * with its field, the preview beside; Skip and Next, Submit on the last question. While it is open the chat's field
 * is hidden (BTN-1949): words of one's own go through "Other".
 */
export function AskPanel({ ask, picks, disabled, ready, onPick, onSkip }: PanelProps) {
  const coarsePointer = useCoarsePointer()
  const [tab, setTab] = useState(0)
  const [pointed, setPointed] = useState<string | null>(null)
  const count = ask.questions.length
  const index = Math.min(tab, count - 1)
  const last = index === count - 1
  const question = ask.questions[index]!
  const pick = picks[index] ?? NO_PICK
  const name = `ask-${ask.id}-${index}`
  const preview = shownPreview(question, pointed, pick.labels)

  const scroll = useRef<HTMLDivElement>(null)
  useLayoutEffect(() => {
    if (scroll.current !== null) scroll.current.scrollTop = 0
  }, [index])

  const choose = (label: string, on: boolean) => onPick(index, chooseLabel(question, pick, label, on))
  const advance = (form: HTMLFormElement | null) => {
    if (!last) setTab(index + 1)
    else if (ready) form?.requestSubmit()
  }

  return (
    <div className={`ask${disabled ? ' ask--off' : ''}`}>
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
            {/* Before the text, so a narrow screen floats it into the top right corner with the text around it. */}
            {count > 1 && (
              <span className="ask__pager">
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
          <div className={`ask__body${preview === undefined ? '' : ' ask__body--preview'}`}>
            <ul className="ask__options">
              {question.options.map((option) => (
                <li key={option.label} onMouseEnter={() => setPointed(option.label)} onMouseLeave={() => setPointed(null)}>
                  <label className="ask__option">
                    <input
                      type={question.multiSelect ? 'checkbox' : 'radio'}
                      name={name}
                      checked={pick.labels.includes(option.label)}
                      onChange={(event) => choose(option.label, event.target.checked)}
                      onFocus={() => setPointed(option.label)}
                    />
                    <span className="ask__label">{option.label}</span>
                    {option.description !== '' && <span className="ask__description">{option.description}</span>}
                  </label>
                </li>
              ))}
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
            </ul>
            {typeof preview === 'string' && <pre className="ask__preview">{preview}</pre>}
            {preview === null && <p className="ask__preview ask__preview--none">{t.session.chat.noPreview}</p>}
          </div>
        </fieldset>
      </div>
      <div className="ask__actions">
        <button
          type="button"
          className="button"
          disabled={disabled}
          onClick={() => {
            onPick(index, NO_PICK)
            if (!last) setTab(index + 1)
            else if (ask.questions.every((each, at) => at === index || pickAnswer(each, picks[at] ?? NO_PICK) === '')) onSkip()
          }}
        >
          {t.session.chat.skip}
        </button>
        <button type="button" className="button button--primary" disabled={disabled || (last && !ready)} onClick={(event) => advance(event.currentTarget.form)}>
          {last ? t.session.chat.submit : t.session.chat.next}
          {!coarsePointer && <kbd className="ask__keys">↵</kbd>}
        </button>
      </div>
    </div>
  )
}

/** An answer as the user gave it: the "Other" text first, then the options it chose. */
function shownAnswer(question: AskQuestion, answer: string): string {
  const parts = [otherAnswer(question, answer), ...chosenLabels(question, answer)].filter((part) => part !== '')
  return parts.length === 0 ? answer : joinLabels(parts)
}

/**
 * The answers of one `AskUserQuestion` call: each question in bold, its answer under it. With the call in the
 * transcript, the card opens to its options with the chosen ones marked.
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

import { useEffect, useState, type ComponentProps, type RefObject } from 'react'
import type { Notice } from '../../../src/notice/notice.js'
import type { TaskCard as Card } from '../../../src/tracker/card.js'
import { isQuestionLabel } from '../../../src/tracker/model.js'
import { say, t } from '../i18n/index.js'
import { useCommand, useLanding } from '../live/useCommand.js'
import { CardError } from './CardError.js'
import { CardJournal } from './CardJournal.js'
import { dropDraft, readDraft, writeDraft } from './cardDrafts.js'
import { MOVE_LANDING_MS } from './CardSide.js'
import './cardAnswer.css'

interface Asked {
  card: Card
  project: string
  /** The session asks in its chat: the card leads there and has no field of its own. */
  inChat: boolean
  onChanged: () => void
}

interface AnswerForm {
  /** The field stands on the card: the task waits for an answer, or the last try left something to say or to finish. */
  open: boolean
  text: string
  type: (text: string) => void
  busy: boolean
  failure: Notice | null
  send: () => void
}

/**
 * The answer to a question left in the task (BTN-2431). The text is the browser's draft until the task is back in the
 * chain: after the comment alone landed (`task.answerKept`) the same words are sent again, and the service writes no second one.
 */
function useAnswer({ card, project, inChat, onChanged }: Asked): AnswerForm {
  const { send, sending, failure } = useCommand()
  const [text, setText] = useState(() => readDraft(project, card.id, 'answer')?.to ?? '')
  const landing = useLanding(`${card.answerable}|${card.ready}`, MOVE_LANDING_MS)
  const busy = sending || landing.on
  const asking = card.labels.some((label) => isQuestionLabel(label.name))
  const kept = failure?.code === 'task.answerKept'
  const late = failure?.code === 'task.notAsking'

  const type = (next: string) => {
    setText(next)
    if (next.trim() === '') dropDraft(project, card.id, 'answer')
    else writeDraft(project, card.id, 'answer', { from: '', to: next })
  }

  // The question is gone, answered here or elsewhere: its draft must not wait for the next one.
  const over = !asking && !busy && !kept && !late
  useEffect(() => {
    if (over) type('')
  }, [over])

  // What the tracker did take shows only in the card read anew.
  useEffect(() => {
    if (kept || late) onChanged()
  }, [failure])

  return {
    open: !inChat && (card.answerable || busy || late || (kept && card.ready)),
    text,
    type,
    busy,
    failure,
    send: () => {
      if (text.trim() === '' || busy) return
      void landing.land(() => send('task/answer', { task: card.id, text: text.trim() })).then((ok) => {
        if (!ok) return
        dropDraft(project, card.id, 'answer')
        onChanged()
      })
    },
  }
}

type JournalProps = Asked & Pick<FieldProps, 'refused' | 'field'> & Omit<ComponentProps<typeof CardJournal>, 'task' | 'comments' | 'history' | 'answer'>

/** The card's comments with the field for the answer over them while the task waits for one. */
export function AskedJournal({ card, project, inChat, refused, field, onChanged, ...journal }: JournalProps) {
  const form = useAnswer({ card, project, inChat, onChanged })
  return (
    <CardJournal
      {...journal}
      task={card.id}
      comments={card.comments}
      history={card.history}
      answer={form.open ? <CardAnswer form={form} refused={refused} primary={card.answerable || journal.editor !== null} field={field} /> : null}
    />
  )
}

interface FieldProps {
  form: AnswerForm
  /** Why the task cannot go into the chain now. */
  refused: Notice | null
  /** The card's one primary button is this one, not "Into the chain". */
  primary: boolean
  field: RefObject<HTMLTextAreaElement | null>
}

function CardAnswer({ form, refused, primary, field }: FieldProps) {
  const off = form.text.trim() === '' || form.busy || refused !== null
  return (
    <form
      className="task-card__draft"
      onSubmit={(event) => {
        event.preventDefault()
        if (!off) form.send()
      }}
    >
      <textarea
        ref={field}
        className="task-card__field task-card__note-field"
        rows={3}
        aria-label={t.card.answer.field}
        placeholder={t.card.answer.field}
        value={form.text}
        readOnly={form.busy}
        aria-invalid={form.failure !== null || undefined}
        onChange={(event) => form.type(event.target.value)}
        onKeyDown={(event) => {
          if (event.key !== 'Enter' || !(event.ctrlKey || event.metaKey)) return
          event.preventDefault()
          if (!off) form.send()
        }}
      />
      <CardError error={form.failure} />
      {refused !== null && <p className="task-card__problem">{t.chain.readyRefused(say(refused))}</p>}
      <div className="task-card__answer-foot">
        <span>{t.card.answer.hint}</span>
        <button type="submit" className={`button${primary ? ' button--primary' : ''}`} title={t.card.answer.sendKeys} disabled={off} aria-busy={form.busy || undefined}>
          {t.card.answer.send}
        </button>
      </div>
    </form>
  )
}

/** The band at the top of the card: where the question is answered, in the field under the comments' heading or in the chat. */
export function AnswerCall({ onChat, onField }: { onChat: (() => void) | null; onField: () => void }) {
  return (
    <div className="task-card__callout task-card__callout--question task-card__callout--act">
      <strong>{onChat === null ? t.card.answer.waits : t.card.answer.inChat}</strong>
      {onChat === null && <span>{t.card.answer.waitsWhy}</span>}
      <button type="button" className="button button--small" onClick={onChat ?? onField}>
        {onChat === null ? t.card.answer.toField : t.card.answer.openChat}
      </button>
    </div>
  )
}

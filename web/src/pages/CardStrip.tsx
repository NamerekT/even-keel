import type { TaskCard as Card } from '../../../src/tracker/card.js'
import { t } from '../i18n/index.js'
import { AgentIcon } from '../layout/accountParts.js'
import { StripRoom } from '../ui/FieldStrip.js'
import { SidePanelIcon } from '../ui/icons.js'
import { PriorityIcon } from '../ui/Priority.js'
import { useTaskRunLook } from './useTaskRun.js'

interface Props {
  card: Card
  /** The description is being edited: the strip does not stick over it. */
  still: boolean
  onOpen: () => void
}

/** The main facts of a card in one column, a line under its title: a press anywhere on it opens the panel of the fields (BTN-2253). */
export function CardStrip({ card, still, onOpen }: Props) {
  const run = useTaskRunLook(card.id)
  const wait = run?.wait ?? null
  const priority = `${t.card.priority}: ${t.card.priorities[card.priority]}`
  return (
    <>
      <div className={`card-strip${still ? ' card-strip--still' : ''}${wait === null ? '' : ' card-strip--waits'}`}>
        <button type="button" className="card-strip__button" aria-haspopup="dialog" onClick={onOpen}>
          <span className="card-strip__fact card-strip__fact--priority" role="img" aria-label={priority} title={priority}>
            <PriorityIcon priority={card.priority} />
          </span>
          {card.milestone !== null && (
            <span className="card-strip__fact card-strip__fact--milestone">
              <span className="card-strip__text">{card.milestone.label}</span>
            </span>
          )}
          {run !== null && (
            <span className="card-strip__fact card-strip__fact--run">
              {run.agent !== null && <AgentIcon agent={run.agent} />}
              <span className="card-strip__text">{run.name}</span>
            </span>
          )}
          <span className="card-strip__open">
            {t.card.fields.title}
            <SidePanelIcon />
          </span>
        </button>
      </div>
      {wait !== null && (
        <div className="field-strip field-strip--wide card-strip__wait">
          <StripRoom line={wait} />
        </div>
      )}
    </>
  )
}

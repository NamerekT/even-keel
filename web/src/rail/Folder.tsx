import { t } from '../i18n/index.js'
import { ChevronIcon } from '../ui/icons.js'
import { seriesStyle } from '../ui/series.js'
import { still } from '../ui/still.js'
import { RailLamp } from './RailLamp.js'
import { folderSummary, type RailFolderItem, type RailRow } from './railRows.js'

const SQUARES = 4

export interface FolderProps {
  item: RailFolderItem
  quiet: readonly string[]
  /** The open page's project is one of the folder's. */
  here: boolean
  /** The folder's card is open. */
  open: boolean
}

/** A folder without a name is called by the keys of its projects. */
export const folderCalled = ({ folder, rows }: RailFolderItem): string => folder.name ?? rows.map((row) => row.key).join(', ')

/** Up to four of the folder's projects in their colours. */
function Squares({ rows, small }: { rows: readonly RailRow[]; small?: boolean }) {
  return (
    <span className={small ? 'rail-squares rail-squares--row' : 'rail-squares'} aria-hidden="true">
      {rows.slice(0, SQUARES).map((row) => (
        <i key={row.project} style={seriesStyle(row.slot)} />
      ))}
    </span>
  )
}

const chatsLabel = ({ count, tone }: NonNullable<RailRow['chats']>) => (tone === 'waiting' ? t.rail.chatsWaiting(count) : t.rail.chatsUnread(count))

function Chats({ chats }: { chats: RailRow['chats'] }) {
  if (chats === null) return null
  return (
    <span className={`rail-chats count-badge chats-badge--${chats.tone}`} role="img" aria-label={chatsLabel(chats)} title={chatsLabel(chats)}>
      {chats.count}
    </span>
  )
}

/** The folded rail's folder: a grey tile with its projects' squares, the name under it. */
export const FolderTile = still(function FolderTile({ item, quiet, here, open }: FolderProps) {
  const { lamp, chats, still: grey } = folderSummary(item.rows, quiet)
  const called = folderCalled(item)
  const classes = ['rail-folder', here && 'rail-folder--here', grey && 'rail-folder--still']
  return (
    <span className="rail-folder-box">
      <button type="button" className={classes.filter(Boolean).join(' ')} data-folder-key={item.folder.id} aria-expanded={open} aria-label={`${called}, ${t.rail.folderProjects(item.rows.length)}`} title={called}>
        <Squares rows={item.rows} />
        {lamp !== 'none' && (
          <span className="rail-tile__lamp">
            <RailLamp row={{ ...item.rows[0]!, lamp }} />
          </span>
        )}
        <Chats chats={chats} />
      </button>
      {item.folder.name !== null && (
        <span className="rail-folder__name" title={item.folder.name}>
          {item.folder.name}
        </span>
      )}
    </span>
  )
})

/** The folder as a row of the open rail and of a phone's screen. */
export const FolderRow = still(function FolderRow({ item, quiet, here, open }: FolderProps) {
  const { chats, busy, ask, still: grey } = folderSummary(item.rows, quiet)
  const called = folderCalled(item)
  const count = item.rows.length
  const classes = ['rail-row rail-row--folder', here && 'rail-row--open', open && 'rail-row--held', grey && 'rail-folder--still']
  return (
    <button type="button" className={classes.filter(Boolean).join(' ')} data-folder-key={item.folder.id} aria-expanded={open} aria-label={`${called}, ${t.rail.folderProjects(count)}`}>
      <span className="rail-row__mark">
        <Squares rows={item.rows} small />
      </span>
      <span className="rail-row__text">
        <span className="rail-row__name">
          <span className="rail-row__title rail-row__title--folder" title={called}>
            {called}
          </span>
        </span>
        <span className="rail-row__line">
          {ask === null ? (
            <span className="rail-row__cut">{busy > 0 ? t.rail.folderBusy(busy, count) : t.rail.folderProjects(count)}</span>
          ) : (
            <>
              <span className="chip rail-row__ask">{t.rail.question}</span>
              <span className="rail-row__task">{ask.task}</span>
            </>
          )}
        </span>
      </span>
      <span className="rail-row__end">
        <Chats chats={chats} />
        <ChevronIcon />
      </span>
    </button>
  )
})

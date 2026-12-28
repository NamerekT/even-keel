import { useLayoutEffect, useRef, useState, type HTMLAttributes, type MouseEvent } from 'react'
import { FOLDER_NAME_LENGTH } from '../../../src/projects/folders.js'
import { t } from '../i18n/index.js'
import { BottomSheet } from '../ui/BottomSheet.js'
import { keepBeside } from '../ui/keepBeside.js'
import { folderCalled } from './Folder.js'
import { RailRow } from './RailRow.js'
import type { RailFolderItem } from './railRows.js'

/** What the card keeps from the window's edges, px. */
const EDGE = 8

interface NameProps {
  name: string | null
  onEdit: () => void
  onName: (name: string | null) => void
}

/** The folder's name: a press turns it into a field; Enter or leaving saves, Escape gives up, empty removes it. */
function FolderName({ name, onEdit, onName }: NameProps) {
  const [text, setText] = useState<string | null>(null)
  // Escape and Enter end the edit before the field's blur does; the blur then has nothing left to save.
  const editing = useRef(false)
  const finish = (save: boolean) => {
    if (!editing.current) return
    editing.current = false
    const next = text?.trim() || null
    setText(null)
    if (save && next !== name) onName(next)
  }
  if (text === null) {
    return (
      <button
        type="button"
        className={name === null ? 'rail-card__name rail-card__name--empty' : 'rail-card__name'}
        title={name === null ? t.rail.nameFolder : t.rail.renameFolder(name)}
        onClick={() => {
          editing.current = true
          onEdit()
          setText(name ?? '')
        }}
      >
        {name ?? t.rail.nameFolder}
      </button>
    )
  }
  return (
    <input
      className="rail-card__input"
      autoComplete="off"
      aria-label={t.rail.folderName}
      maxLength={FOLDER_NAME_LENGTH}
      autoFocus
      value={text}
      onFocus={(event) => event.target.select()}
      onChange={(event) => setText(event.target.value)}
      onBlur={() => finish(true)}
      onKeyDown={(event) => {
        if (event.key !== 'Enter' && event.key !== 'Escape') return
        event.preventDefault()
        event.stopPropagation()
        finish(event.key === 'Enter')
      }}
    />
  )
}

export interface FolderCardProps {
  item: RailFolderItem
  /** The open page's project. */
  open: string | null
  /** By place in the folder, the key that opens it while the modifiers are held. */
  digits: readonly (string | null)[] | null
  /** Focus goes into the card: it was opened by the keyboard. */
  focus: boolean
  onEdit: () => void
  onName: (name: string | null) => void
  onClose: () => void
  /** A project of the card was picked. */
  onChosen: () => void
  handlers: HTMLAttributes<HTMLDivElement>
}

function Rows({ item, open, digits, onChosen }: Pick<FolderCardProps, 'item' | 'open' | 'digits' | 'onChosen'>) {
  const chose = (event: MouseEvent) => (event.target as Element).closest('a') !== null && onChosen()
  return (
    <div className="rail-card__rows" data-folder-rows="" onClick={chose}>
      {item.rows.map((row, index) => (
        <div key={row.project} className="rail-card__row" data-in={index} data-folder={item.folder.id} data-project={row.project}>
          <RailRow row={row} open={row.project === open} />
          {digits?.[index] != null && <span className="rail__digit">{digits[index]}</span>}
        </div>
      ))}
    </div>
  )
}

/** A folder opened to the right of its place in the rail (`docs/web/rail.md`, "Folders"). */
export function FolderCard({ anchor, folded, ...props }: FolderCardProps & { anchor: () => Element | null; folded: boolean }) {
  const { item, focus, onEdit, onName, onClose, handlers } = props
  const card = useRef<HTMLDivElement>(null)
  const close = useRef(onClose)
  close.current = onClose

  // Beside its folder, lifted as far as the rail's foot needs it: the rows and their count change its height.
  const place = () => {
    const box = card.current
    const from = anchor()
    // Not the parent: `.rail__opened` has no box, and the card is positioned from the rail.
    const rail = box?.closest('.rail')
    if (box === null || from === null || rail == null) return
    const at = from.getBoundingClientRect()
    const frame = rail.getBoundingClientRect()
    const top = Math.max(EDGE, Math.min(at.top - frame.top - EDGE, frame.height - box.offsetHeight - EDGE))
    box.style.top = `${top}px`
    box.style.setProperty('--from', `${at.top - frame.top - top + at.height / 2}px`)
  }
  useLayoutEffect(place)

  useLayoutEffect(() => {
    const from = anchor()
    if (from === null || card.current === null) return
    return keepBeside(from, card.current, place, () => close.current())
  }, [item.folder.id, folded])

  useLayoutEffect(() => {
    if (focus) card.current?.querySelector<HTMLElement>('[data-press-key]')?.focus()
  }, [item.folder.id, focus])

  return (
    <div ref={card} className="rail-card" data-folder-card="" role="group" aria-label={folderCalled(item)} {...handlers}>
      <div className="rail-card__head">
        <FolderName key={item.folder.id} name={item.folder.name} onEdit={onEdit} onName={onName} />
        <span className="rail-card__count">{item.rows.length}</span>
      </div>
      <Rows {...props} />
    </div>
  )
}

/** On a phone there is no room to the right: the folder opens as a sheet. */
export function FolderSheet(props: FolderCardProps) {
  const { item, onEdit, onName, onClose, handlers } = props
  return (
    <BottomSheet
      className="rail-sheet"
      onClose={onClose}
      title={
        <span className="rail-card__head">
          <FolderName key={item.folder.id} name={item.folder.name} onEdit={onEdit} onName={onName} />
          <span className="rail-card__count">{item.rows.length}</span>
        </span>
      }
    >
      <div className="rail-card rail-card--sheet" data-folder-card="" {...handlers}>
        <Rows {...props} />
      </div>
    </BottomSheet>
  )
}

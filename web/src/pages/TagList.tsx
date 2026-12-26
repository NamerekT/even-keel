import { useLayoutEffect, useRef, useState, type KeyboardEvent } from 'react'
import { flushSync } from 'react-dom'
import { language, t } from '../i18n/index.js'
import { tagListTexts } from '../i18n/tag-list.js'
import { FoundText } from '../ui/FoundText.js'
import { CloseIcon, SearchIcon } from '../ui/icons.js'
import { SuggestField } from '../ui/SuggestField.js'
import { pendingRow } from './settingsDraft.js'
import { linesText } from './settingsRows.js'
import { useTableDraft } from './settingsTableDraft.js'
import { layTags } from './tagLayout.js'
import { foundTag, orderedTags, sameTag, tagsOf, withTag } from './tagRows.js'
import './tagList.css'

interface TagListProps {
  /** The field of the draft; a value typed and not added yet is kept there. */
  field: string
  label: string
  /** The values as lines. */
  value: string
  /** What the field asks for: "Find or add a …". */
  add: string
  empty: string
  /** The list Even Keel came with: its values stand after the user's own. */
  factory?: readonly string[]
  /** Finds a value by more than a part of it. */
  finds?: (name: string, query: string) => boolean
  /** Offered under the field on focus; any other value may still be typed. */
  suggest?: readonly string[]
  /** The suggestions are still read. */
  reading?: boolean
  /** Values the list has without being told, never added to it; `already` — what the button says of one. */
  builtin?: { values: readonly string[]; already: string }
  mono?: boolean
  invalid?: boolean
  /** So many tags stand at first, with "N more" after them, instead of the four rows. */
  first?: number
  onChange: (value: string) => void
}

/**
 * A list field as tags, four rows of them until "Show all", over one field that finds as it is typed and adds
 * (BTN-2357). A text that finds something is a search and stays out of the draft; one that finds nothing is a new value
 * on its way: it counts as a change and a save takes it, added or not.
 */
export function TagList({ field, label, value, add, empty, factory, finds, suggest, reading, builtin, mono = false, invalid = false, first, onChange }: TagListProps) {
  const texts = tagListTexts()
  const store = useTableDraft()
  const pending = store?.draft.adding?.[field]
  const [search, setSearch] = useState('')
  const [open, setOpen] = useState(false)
  const [editing, setEditing] = useState<number | null>(null)
  const box = useRef<HTMLDivElement>(null)
  const list = useRef<HTMLUListElement>(null)
  // The tag whose editor a key closed: it takes the focus back.
  const refocus = useRef<number | null>(null)

  const values = tagsOf(value)
  const tags = orderedTags(values, factory, language)
  const query = pending?.cells[0] ?? search
  const searching = query.trim() !== ''
  const found = (name: string, text = query) => text.trim() === '' || foundTag(name, text, finds)
  const count = tags.filter((tag) => found(tag.name)).length
  const builtIn = (text: string) => builtin?.values.some((each) => sameTag(each, text)) === true
  const repeat = searching && values.some((each) => sameTag(each, query))
  const refused = repeat || (searching && builtIn(query))

  const type = (text: string) => {
    const fresh = store !== null && text.trim() !== '' && !builtIn(text) && !values.some((each) => found(each, text))
    setSearch(fresh ? '' : text)
    store?.setDraft((before) => pendingRow(before, field, fresh ? { cells: [text], value: linesText(withTag(values, text.trim(), factory)), valid: true } : null))
  }
  const put = (text: string) => {
    const name = text.trim()
    if (name === '' || builtIn(name) || values.some((each) => sameTag(each, name))) return
    onChange(linesText(withTag(values, name, factory)))
    type('')
  }

  const keyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key === 'Enter') {
      // Enter would submit the form, and with it the save.
      event.preventDefault()
      if (!event.nativeEvent.isComposing) put(query)
    } else if (event.key === 'Escape' && query !== '') {
      event.preventDefault()
      event.stopPropagation()
      type('')
    }
  }

  const lay = () => {
    if (list.current !== null) layTags(list.current, { open, searching, first })
  }
  useLayoutEffect(() => {
    if (editing !== null) return
    lay()
    const back = refocus.current
    refocus.current = null
    if (back !== null) list.current?.querySelector<HTMLElement>(`[data-at="${back}"] .tag-list__text`)?.focus()
  }, [value, query, open, editing, language])

  const relay = useRef(lay)
  relay.current = lay
  useLayoutEffect(() => {
    if (typeof ResizeObserver === 'undefined') return
    let width = list.current!.clientWidth
    const observer = new ResizeObserver(() => {
      const now = list.current?.clientWidth ?? width
      if (now === width) return
      width = now
      relay.current()
    })
    observer.observe(list.current!)
    return () => observer.disconnect()
  }, [])

  const fold = () => {
    flushSync(() => setOpen(!open))
    // Folded, a long list leaves the reader below it.
    if (open) box.current?.scrollIntoView({ block: 'nearest' })
  }

  /** The keyboard goes on from the next cross; a press by a hand takes the focus nowhere. */
  const remove = (at: number, cross: HTMLElement, byKey: boolean) => {
    const seen = [...list.current!.querySelectorAll<HTMLElement>('.tag-list__tag:not([hidden]) .tag-list__remove')]
    const place = seen.indexOf(cross)
    const next = seen[place + 1] ?? seen[place - 1] ?? box.current!.querySelector<HTMLElement>('.tag-list__input')
    if (byKey) next?.focus()
    onChange(linesText(values.filter((_, each) => each !== at)))
  }

  const end = (at: number, next: string | null, byKey: boolean) => {
    if (byKey) refocus.current = at
    setEditing(null)
    if (next !== null && next !== values[at]) onChange(linesText(values.map((each, index) => (index === at ? next : each))))
  }

  const input = { className: 'tag-list__input', placeholder: add, value: query }
  return (
    <div className={`tag-list${mono ? ' tag-list--mono' : ''}${invalid ? ' tag-list--invalid' : ''}`} ref={box} role="group" aria-label={label}>
      <ul className="tag-list__tags" ref={list}>
        {tags.map(({ name, at }) => (
          <li key={values.indexOf(name) === at ? name : `${name}\n${at}`} className={`tag-list__tag${searching && sameTag(name, query) ? ' tag-list__tag--same' : ''}`} data-at={at} data-found={found(name)}>
            {editing === at ? (
              <TagEdit name={name} label={texts.change(name)} taken={[...values.filter((_, each) => each !== at), ...(builtin?.values ?? [])]} onEnd={(next, byKey) => end(at, next, byKey)} />
            ) : (
              <>
                <button type="button" className="tag-list__text" title={texts.changeTitle(name)} aria-label={texts.change(name)} onClick={() => setEditing(at)}>
                  <FoundText text={name} words={searching ? [query.trim().toLowerCase()] : []} />
                </button>
                <button type="button" className="tag-list__remove" title={t.settings.remove(name)} aria-label={t.settings.remove(name)} onClick={(event) => remove(at, event.currentTarget, event.detail === 0)}>
                  <CloseIcon />
                </button>
              </>
            )}
          </li>
        ))}
        {count === 0 && <li className="tag-list__empty">{values.length === 0 && !searching ? empty : texts.nothing}</li>}
        <li className="tag-list__rest" hidden>
          <button type="button" className="tag-list__more" aria-expanded={open} onClick={fold}>
            {open ? texts.showLess : first === undefined ? texts.showAll(count) : texts.more(count - first)}
          </button>
        </li>
      </ul>
      <div className="tag-list__foot">
        <SearchIcon />
        {suggest === undefined ? (
          <input {...input} aria-label={add} autoComplete="off" spellCheck={false} onChange={(event) => type(event.target.value)} onKeyDown={keyDown} />
        ) : (
          <SuggestField
            {...input}
            label={add}
            anchor={box}
            mono={mono}
            options={suggest.filter((each) => !values.some((own) => sameTag(own, each)))}
            loading={reading}
            onChange={type}
            onPick={put}
            onKeyDown={keyDown}
          />
        )}
        <button type="button" className="tag-list__add" disabled={!searching || refused} onClick={() => put(query)}>
          {repeat ? texts.already : refused ? builtin!.already : t.settings.add}
        </button>
      </div>
    </div>
  )
}

/** A tag's value while it is changed: Enter and leaving it keep a value the list can take, Escape puts the old one back. */
function TagEdit({ name, label, taken, onEnd }: { name: string; label: string; taken: readonly string[]; onEnd: (next: string | null, byKey: boolean) => void }) {
  const [text, setText] = useState(name)
  const field = useRef<HTMLInputElement>(null)
  // Taking the editor out of the page blurs it once more.
  const over = useRef(false)
  const refused = text.trim() === '' || (text.trim() !== name && taken.some((each) => sameTag(each, text)))
  const done = (next: string | null, byKey: boolean) => {
    if (over.current) return
    over.current = true
    onEnd(next, byKey)
  }
  useLayoutEffect(() => {
    field.current!.focus()
    field.current!.select()
  }, [])
  return (
    <input
      ref={field}
      className="tag-list__edit"
      aria-label={label}
      aria-invalid={refused || undefined}
      title={refused && text.trim() !== '' ? tagListTexts().already : undefined}
      autoComplete="off"
      spellCheck={false}
      size={Math.max(4, text.length)}
      value={text}
      onChange={(event) => setText(event.target.value)}
      onBlur={() => done(refused ? null : text.trim(), false)}
      onKeyDown={(event) => {
        if (event.key !== 'Enter' && event.key !== 'Escape') return
        event.preventDefault()
        event.stopPropagation()
        if (event.key === 'Escape') done(null, true)
        else if (!refused && !event.nativeEvent.isComposing) done(text.trim(), true)
      }}
    />
  )
}

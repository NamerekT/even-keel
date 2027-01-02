import { useLayoutEffect, useRef, useState, type KeyboardEvent } from 'react'
import { language, t } from '../i18n/index.js'
import { tagListTexts } from '../i18n/tag-list.js'
import { FoundText } from '../ui/FoundText.js'
import { CloseIcon, SearchIcon } from '../ui/icons.js'
import { ListFoot } from '../ui/ListFoot.js'
import { usePageSize } from '../ui/pageSize.js'
import { portionOf } from '../ui/portion.js'
import { SuggestField } from '../ui/SuggestField.js'
import { pendingRow } from './settingsDraft.js'
import { linesText } from './settingsRows.js'
import { useTableDraft } from './settingsTableDraft.js'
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
  onChange: (value: string) => void
}

/**
 * A list field as tags, a portion of them under the shared list foot (BTN-2795), over one field that finds as it is
 * typed and adds (BTN-2357). A text that finds something is a search and stays out of the draft; one that finds nothing
 * is a new value on its way: it counts as a change and a save takes it, added or not.
 */
export function TagList({ field, label, value, add, empty, factory, finds, suggest, reading, builtin, mono = false, invalid = false, onChange }: TagListProps) {
  const texts = tagListTexts()
  const store = useTableDraft()
  const pending = store?.draft.adding?.[field]
  const [search, setSearch] = useState('')
  /** The portions opened, and under which search: a search over, the list stands as it was. */
  const [opened, setOpened] = useState({ query: '', steps: 0 })
  const portion = usePageSize()
  const [editing, setEditing] = useState<number | null>(null)
  const box = useRef<HTMLDivElement>(null)
  const list = useRef<HTMLUListElement>(null)
  const body = useRef<HTMLDivElement>(null)
  // The height without a search: a search keeps it, so the field under the tags stays under the fingers.
  const height = useRef(0)
  // The tag whose editor a key closed: it takes the focus back.
  const refocus = useRef<number | null>(null)

  const values = tagsOf(value)
  const tags = orderedTags(values, factory, language)
  const query = pending?.cells[0] ?? search
  const searching = query.trim() !== ''
  const found = (name: string, text = query) => text.trim() === '' || foundTag(name, text, finds)
  const matching = tags.filter((tag) => found(tag.name))
  const steps = opened.query === query ? opened.steps : 0
  const page = portionOf(matching.length, steps, portion)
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

  useLayoutEffect(() => {
    const node = body.current!
    if (!searching) {
      node.style.minHeight = ''
      height.current = node.getBoundingClientRect().height
    } else if (height.current > 0) node.style.minHeight = `${height.current}px`
  })
  useLayoutEffect(() => {
    if (editing !== null) return
    const back = refocus.current
    refocus.current = null
    if (back !== null) list.current?.querySelector<HTMLElement>(`[data-at="${back}"] .tag-list__text`)?.focus()
  }, [value, editing])

  /** The keyboard goes on from the next cross; a press by a hand takes the focus nowhere. */
  const remove = (at: number, cross: HTMLElement, byKey: boolean) => {
    const seen = [...list.current!.querySelectorAll<HTMLElement>('.tag-list__remove')]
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
      <div className="tag-list__body" ref={body}>
        <ul className="tag-list__tags" ref={list}>
          {matching.slice(0, page.shown).map(({ name, at }) => (
            <li key={values.indexOf(name) === at ? name : `${name}\n${at}`} className={`tag-list__tag${searching && sameTag(name, query) ? ' tag-list__tag--same' : ''}`} data-at={at}>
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
          {matching.length === 0 && <li className="tag-list__empty">{values.length === 0 && !searching ? empty : texts.nothing}</li>}
        </ul>
        <ListFoot
          className="tag-list__paging"
          shown={page.shown}
          next={page.next}
          collapsible={page.collapsible}
          tip={t.listFoot.hidden(matching.length - page.shown)}
          onMore={() => setOpened({ query, steps: steps + 1 })}
          onCollapse={() => setOpened({ query, steps: 0 })}
        />
      </div>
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

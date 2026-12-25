import { fits, rowsTaken } from './tagRows.js'

/** The rows a list shows before "Show all"; one row over them is shown whole, without the button. */
const ROWS = 4

/**
 * Hides what does not show: the tags past the rows, those the search does not find, the button nobody needs. The
 * `hidden` of the items is this function's alone. While something is searched the list keeps the height it has without
 * the search, so the field under it stays under the fingers. `first` — so many tags show instead of the rows.
 */
export function layTags(list: HTMLElement, { open, searching, first }: { open: boolean; searching: boolean; first?: number }) {
  const tags = [...list.querySelectorAll<HTMLElement>('.tag-list__tag')]
  const rest = list.querySelector<HTMLElement>('.tag-list__rest')!
  list.style.minHeight = ''
  for (const item of [...tags, rest]) item.hidden = false
  if (first !== undefined) return layFirst(list, tags, rest, { open, searching, first })
  const style = getComputedStyle(list)
  const px = (text: string) => Number.parseFloat(text) || 0
  const gap = px(style.columnGap)
  const room = list.getBoundingClientRect().width - px(style.paddingLeft) - px(style.paddingRight)
  const widthOf = (item: HTMLElement) => item.getBoundingClientRect().width
  const more = widthOf(rest)
  const tall = (tags[0] ?? rest).getBoundingClientRect().height

  const show = (items: HTMLElement[], whole: number, rows: number) => {
    const widths = items.map(widthOf)
    const over = rowsTaken(widths, room, gap) > whole
    rest.hidden = !over
    if (over && !open) for (const item of items.slice(fits(widths, more, room, gap, rows))) item.hidden = true
  }

  if (!searching) return show(tags, ROWS + 1, ROWS)
  const found = tags.filter((tag) => tag.dataset.found === 'true')
  // The message of an empty search is no part of the height to keep.
  const empty = list.querySelector<HTMLElement>('.tag-list__empty')
  if (empty !== null && tags.length > 0) empty.hidden = true
  show(tags, ROWS + 1, ROWS)
  const height = list.getBoundingClientRect().height
  if (empty !== null) empty.hidden = false
  for (const tag of tags) tag.hidden = !found.includes(tag)
  rest.hidden = false
  const inside = height - px(style.paddingTop) - px(style.paddingBottom)
  const held = tall === 0 ? ROWS : Math.max(1, Math.round((inside + gap) / (tall + gap)))
  show(found, held, held)
  list.style.minHeight = `${height}px`
}

function layFirst(list: HTMLElement, tags: HTMLElement[], rest: HTMLElement, { open, searching, first }: { open: boolean; searching: boolean; first: number }) {
  const show = (items: HTMLElement[]) => {
    rest.hidden = items.length <= first
    if (!open) for (const item of items.slice(first)) item.hidden = true
  }
  if (!searching) return show(tags)
  const empty = list.querySelector<HTMLElement>('.tag-list__empty')
  if (empty !== null && tags.length > 0) empty.hidden = true
  show(tags)
  const height = list.getBoundingClientRect().height
  if (empty !== null) empty.hidden = false
  for (const tag of tags) tag.hidden = tag.dataset.found !== 'true'
  show(tags.filter((tag) => !tag.hidden))
  list.style.minHeight = `${height}px`
}

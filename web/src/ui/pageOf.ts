export interface PageOf<Item> {
  items: Item[]
  /** The page shown, from 0: the one asked, moved back when the list has fewer pages by now. */
  page: number
  pages: number
  /** The places of the first and the last row in the whole list, from 1; both 0 in an empty list. */
  from: number
  to: number
}

/** One page of a list the browser holds whole, for the `Pager` under it. */
export function pageOf<Item>(list: readonly Item[], asked: number, size: number): PageOf<Item> {
  const pages = Math.max(1, Math.ceil(list.length / size))
  const page = Math.min(Math.max(asked, 0), pages - 1)
  const items = list.slice(page * size, (page + 1) * size)
  return { items, page, pages, from: Math.min(page * size + 1, list.length), to: page * size + items.length }
}

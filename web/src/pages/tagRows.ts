export interface Tag {
  name: string
  /** Its place in the setting, whatever place it is shown at. */
  at: number
}

/** The values of a list field kept as lines; a blank line is none. */
export const tagsOf = (text: string): string[] => text.split('\n').map((line) => line.trim()).filter((line) => line !== '')

/** Own values first, as the setting holds them, then those Even Keel came with by the alphabet of the page's language. */
export function orderedTags(values: readonly string[], factory: readonly string[] | undefined, language: string): Tag[] {
  const tags = values.map((name, at) => ({ name, at }))
  if (factory === undefined) return tags
  const came = new Set(factory)
  return [...tags.filter((tag) => !came.has(tag.name)), ...tags.filter((tag) => came.has(tag.name)).sort((a, b) => a.name.localeCompare(b.name, language))]
}

/**
 * The values with one more: a new one goes first, one of the factory list to its place there, so the list put back
 * as it came equals the factory one, which the service then does not store as the user's own.
 */
export function withTag(values: readonly string[], name: string, factory: readonly string[] | undefined): string[] {
  const place = factory?.indexOf(name) ?? -1
  if (factory === undefined || place < 0) return [name, ...values]
  const next = values.findIndex((value) => factory.indexOf(value) > place)
  return next < 0 ? [...values, name] : [...values.slice(0, next), name, ...values.slice(next)]
}

const plain = (text: string) => text.trim().toLocaleLowerCase()

export const sameTag = (a: string, b: string): boolean => plain(a) === plain(b)

/** A tag is found by a part of it, or by what `finds` says of it, such as the text of a button it catches. */
export const foundTag = (name: string, query: string, finds?: (name: string, query: string) => boolean): boolean =>
  plain(name).includes(plain(query)) || finds?.(name, query.trim()) === true

/** A width measured on the page is rounded: this much over the room still stands in it. */
const SLACK = 0.1

/** How many rows boxes of these widths wrap into. */
export function rowsTaken(widths: readonly number[], room: number, gap: number): number {
  let rows = 0
  let used = Infinity
  for (const width of widths) {
    if (used + gap + width > room + SLACK) {
      rows += 1
      used = width
    } else used += gap + width
  }
  return rows
}

/** How many of the first tags stand in `rows` rows with the button of `more` px after the last of them. */
export function fits(widths: readonly number[], more: number, room: number, gap: number, rows: number): number {
  let count = widths.length
  while (count > 0 && rowsTaken([...widths.slice(0, count), more], room, gap) > rows) count -= 1
  return count
}

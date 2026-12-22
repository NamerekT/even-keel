/** What stands for a password in every text a session gets. */
export const MASK = '•••'

/** A shorter value is hidden only as a whole word: hiding each `a` would leave no page to read. */
const ANYWHERE_FROM = 4

/**
 * The values of password fields seen while the browser runs. The accessibility tree gives them in plain text, as the
 * field's value and inside the name of an element labelled by the field, so they are taken out of every text.
 */
export class Hidden {
  private readonly values = new Set<string>()
  /** Those the person keeps with Even Keel and a session typed by their names (BTN-2210). */
  private readonly kept = new Set<string>()
  private patterns: RegExp[] | undefined

  add(value: string): void {
    if (value.trim() === '' || this.values.has(value)) return
    this.values.add(value)
    this.patterns = undefined
  }

  keep(value: string): void {
    this.add(value)
    this.kept.add(value)
  }

  get keeps(): boolean {
    return this.kept.size > 0
  }

  /** Whether the text shows a kept secret: a picture of it cannot be scrubbed. */
  shows(text: string): boolean {
    return patternsOf(this.kept).some((pattern) => pattern.test(text))
  }

  scrub(text: string): string {
    this.patterns ??= patternsOf(this.values)
    return this.patterns.reduce((found, pattern) => found.replace(pattern, MASK), text)
  }
}

function patternsOf(values: ReadonlySet<string>): RegExp[] {
  const forms = new Set<string>()
  for (const value of values) {
    const tidy = value.replace(/\s+/g, ' ').trim()
    for (const each of [value, tidy]) {
      const encoded = percentOf(each)
      for (const form of [each, JSON.stringify(each).slice(1, -1), encoded, encoded.replaceAll('%20', '+'), new URLSearchParams({ v: each }).toString().slice(2)]) forms.add(form)
    }
  }
  return [...forms]
    .sort((a, b) => b.length - a.length)
    .map((form) => {
      const literal = form.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
      return new RegExp(form.length >= ANYWHERE_FROM ? literal : `(?<![\\p{L}\\p{N}])${literal}(?![\\p{L}\\p{N}])`, 'gu')
    })
}

/** A lone surrogate has no percent form. */
function percentOf(value: string): string {
  try {
    return encodeURIComponent(value)
  } catch {
    return value
  }
}

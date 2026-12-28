import { formsOf, replaced, spansOf, type Form } from '../secret-requests/forms.js'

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
  private forms: Form[] | undefined

  add(value: string): void {
    if (value.trim() === '' || this.values.has(value)) return
    this.values.add(value)
    this.forms = undefined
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
    return spansOf(text, formsFor(this.kept)).length > 0
  }

  scrub(text: string): string {
    this.forms ??= formsFor(this.values)
    return replaced(text, spansOf(text, this.forms))
  }
}

/** Of each value as it is and with the whitespace the tree collapses. */
function formsFor(values: ReadonlySet<string>): Form[] {
  return [...values].flatMap((value) => [...new Set([value, value.replace(/\s+/g, ' ').trim()])].flatMap((each) => formsOf(each, MASK, { whole: each.length < ANYWHERE_FROM })))
}

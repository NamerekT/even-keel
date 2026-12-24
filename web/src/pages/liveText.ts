import { dictatedText } from './dictation.js'

const wordsOf = (text: string): string[] => text.split(/\s+/).filter((word) => word !== '')

/**
 * The field's text while a live dictation goes on (BTN-1532): what stands in it, then the open phrase, which comes whole
 * and corrected each time. A person may edit the field meanwhile: nothing they wrote is overwritten, and nothing they
 * saw or removed is written again — of a phrase edited inside, only the words said after the edit go on.
 */
export class LiveText {
  private open = ''
  /** The words of the open phrase the person's edit has made theirs. */
  private taken = 0

  constructor(private before: string) {}

  /** The open phrase as it is heard now; the field's text. */
  interim(text: string): string {
    this.open = this.rest(text)
    return dictatedText(this.before, this.open)
  }

  /** The open phrase is ready: the next one begins. The field's text. */
  final(text: string): string {
    this.before = dictatedText(this.before, this.rest(text))
    this.open = ''
    this.taken = 0
    return this.before
  }

  /** The field is not what was written last: the person changed it. */
  edited(value: string): void {
    if (this.open !== '' && value.endsWith(this.open)) {
      this.before = value.slice(0, -this.open.length)
      return
    }
    this.before = value
    this.taken += wordsOf(this.open).length
    this.open = ''
  }

  private rest(text: string): string {
    return this.taken === 0 ? text.trim() : wordsOf(text).slice(this.taken).join(' ')
  }
}

const QUOTA_PAUSE_MS = 60_000
const FAILURE_PAUSE_MS = 5 * 60_000

/** Until when the microphone works another way after live dictation ended with this code; `null` — the next press is live again. */
export function liveOffUntil(code: string, now: number): number | null {
  if (code === 'dictation.limit' || code === 'request.noAnswer') return null
  return now + (code === 'dictation.liveQuota' ? QUOTA_PAUSE_MS : FAILURE_PAUSE_MS)
}

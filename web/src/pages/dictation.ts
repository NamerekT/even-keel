/**
 * Dictation into a chat field through the browser's own speech recognition (Web Speech API, BTN-1343). The DOM
 * library of TypeScript has no `SpeechRecognition` yet, so the few members the field uses are typed here.
 */

export interface SpeechAlternative {
  transcript: string
}

export interface SpeechResultLike {
  readonly length: number
  readonly [index: number]: SpeechAlternative
}

export interface SpeechResultsLike {
  readonly length: number
  readonly [index: number]: SpeechResultLike
}

export interface SpeechRecognitionLike {
  lang: string
  continuous: boolean
  interimResults: boolean
  onresult: ((event: { results: SpeechResultsLike }) => void) | null
  onerror: ((event: { error: string }) => void) | null
  onend: (() => void) | null
  start(): void
  stop(): void
  abort(): void
}

export type SpeechRecognitionConstructor = new () => SpeechRecognitionLike

interface SpeechScope {
  isSecureContext?: boolean
  SpeechRecognition?: unknown
  webkitSpeechRecognition?: unknown
  navigator?: { userAgent: string; platform: string; maxTouchPoints: number }
}

/**
 * The browser's recognizer, or `null` where the field shows no microphone: a browser without the API (Firefox), a
 * page over plain HTTP, where the browser gives no microphone anyway, and iOS, whose recognizer gave nothing for
 * English speech on an iPhone (BTN-1898) while the keyboard's own microphone is right there.
 */
export function speechRecognitionOf(scope: SpeechScope): SpeechRecognitionConstructor | null {
  if (scope.isSecureContext !== true) return null
  if (scope.navigator !== undefined && isAppleTouch(scope.navigator)) return null
  const found = scope.SpeechRecognition ?? scope.webkitSpeechRecognition
  return typeof found === 'function' ? (found as SpeechRecognitionConstructor) : null
}

/** An iPhone or an iPad; an iPad asking for the desktop page passes for a Mac but has touch points. */
export function isAppleTouch({ userAgent, platform, maxTouchPoints }: NonNullable<SpeechScope['navigator']>): boolean {
  return /iPhone|iPad|iPod/.test(userAgent) || (platform === 'MacIntel' && maxTouchPoints > 1)
}

/**
 * The language to recognize: the browser's first one, region and all, since the page's language may be the hub's
 * configured one and not the speaker's (BTN-1898); the page's language when the browser names none.
 */
export function recognitionLanguage(browser: readonly string[], page: string): string {
  return browser[0] || page
}

/** What was said so far: the best guess of every result, final and interim alike, in order. */
export function saidText(results: SpeechResultsLike): string {
  const parts: string[] = []
  for (let index = 0; index < results.length; index++) {
    const said = results[index]?.[0]?.transcript.trim()
    if (said) parts.push(said)
  }
  return parts.join(' ')
}

/** Where in the field the words go: at the caret, over what was selected. */
export interface Place {
  before: string
  selected: string
  after: string
}

export function placeAt(text: string, start: number, end: number): Place {
  return { before: text.slice(0, start), selected: text.slice(start, end), after: text.slice(end) }
}

/** The field's text in three pieces, the words between the other two; the gaps around them are in those two. */
export interface Dictated {
  before: string
  words: string
  after: string
}

const QUOTES = '"\'`«»„“”‚‘’'
/** Nothing, a space, an opening bracket or an opening quote. A quote opens where a word could begin: `“` closes in German. */
const OPEN_BEFORE = new RegExp(`(?:^|[\\s([{]|(?:^|[\\s([{])[${QUOTES}])$`)
/** A dot with a letter behind it begins a name, such as `.env`. */
const PUNCTUATION = '[,;:!?…]|\\.(?![\\p{L}\\p{N}])'
/** Nothing, a space, punctuation, a closing bracket or a closing quote. */
const CLOSED_AFTER = new RegExp(`^(?:$|\\s|${PUNCTUATION}|[)\\]}]|[${QUOTES}](?:$|[\\s.,;:!?…)\\]}]))`, 'u')
/** Live dictation may cut speech so that a phrase begins with the full stop of the one before it. */
const PUNCTUATED = new RegExp(`^(?:${PUNCTUATION})`, 'u')

/**
 * The field with what was said in its place: the one insertion of every way of dictation. The words come as they are,
 * the case and the full stop too: a guess would spoil names and German nouns.
 */
export function dictated({ before, selected, after }: Place, said: string): Dictated {
  if (said === '') return { before, words: selected, after }
  const joined = OPEN_BEFORE.test(before) || PUNCTUATED.test(said)
  return { before: joined ? before : `${before} `, words: said, after: CLOSED_AFTER.test(after) ? after : ` ${after}` }
}

export type DictationProblem = 'blocked' | 'noMicrophone' | 'network' | 'silence' | 'failed'

/** Why dictation stopped, by the recognizer's error code; `null` for a stop the page asked for itself. */
export function dictationProblem(error: string): DictationProblem | null {
  switch (error) {
    case 'aborted':
      return null
    case 'not-allowed':
    case 'service-not-allowed':
      return 'blocked'
    case 'audio-capture':
      return 'noMicrophone'
    case 'network':
      return 'network'
    case 'no-speech':
      return 'silence'
    default:
      return 'failed'
  }
}

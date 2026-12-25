import { describe, expect, it } from 'vitest'
import { dictated, dictationProblem, placeAt, recognitionLanguage, saidText, speechRecognitionOf, type SpeechResultsLike } from './dictation.js'

function results(...said: string[]): SpeechResultsLike {
  return said.map((transcript) => [{ transcript }])
}

describe('speechRecognitionOf', () => {
  class Recognizer {}

  it('takes the standard constructor, then the prefixed one', () => {
    expect(speechRecognitionOf({ isSecureContext: true, SpeechRecognition: Recognizer })).toBe(Recognizer)
    expect(speechRecognitionOf({ isSecureContext: true, webkitSpeechRecognition: Recognizer })).toBe(Recognizer)
  })

  it('gives none in a browser without the API', () => {
    expect(speechRecognitionOf({ isSecureContext: true })).toBeNull()
    expect(speechRecognitionOf({ isSecureContext: true, SpeechRecognition: 'not a constructor' })).toBeNull()
  })

  it('gives none to a page over plain HTTP', () => {
    expect(speechRecognitionOf({ isSecureContext: false, SpeechRecognition: Recognizer })).toBeNull()
    expect(speechRecognitionOf({ SpeechRecognition: Recognizer })).toBeNull()
  })

  const IPHONE = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Mobile/15E148 Safari/604.1'
  const MAC = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Safari/605.1.15'
  const ANDROID = 'Mozilla/5.0 (Linux; Android 15; Pixel 9) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Mobile Safari/537.36'

  function on(userAgent: string, platform: string, maxTouchPoints: number) {
    return speechRecognitionOf({ isSecureContext: true, webkitSpeechRecognition: Recognizer, navigator: { userAgent, platform, maxTouchPoints } })
  }

  it('gives none on an iPhone or an iPad, the iPad asking for the desktop page included', () => {
    expect(on(IPHONE, 'iPhone', 5)).toBeNull()
    expect(on(IPHONE.replace('iPhone; CPU iPhone OS', 'iPad; CPU OS'), 'iPad', 5)).toBeNull()
    expect(on(MAC, 'MacIntel', 5)).toBeNull()
  })

  it('keeps it on a Mac and on Android', () => {
    expect(on(MAC, 'MacIntel', 0)).toBe(Recognizer)
    expect(on(ANDROID, 'Linux armv8l', 5)).toBe(Recognizer)
  })
})

describe('recognitionLanguage', () => {
  it("takes the browser's first language, region and all", () => {
    expect(recognitionLanguage(['ru-RU', 'en-US'], 'en')).toBe('ru-RU')
  })

  it("falls back to the page's language without one", () => {
    expect(recognitionLanguage([], 'en')).toBe('en')
    expect(recognitionLanguage([''], 'ru')).toBe('ru')
  })
})

describe('saidText', () => {
  it('joins every result in order, trimming the leading space a continuous result has', () => {
    expect(saidText(results('hello', ' world', ' again'))).toBe('hello world again')
  })

  it('skips empty results and a result without alternatives', () => {
    expect(saidText([[{ transcript: 'one' }], [{ transcript: '  ' }], [], [{ transcript: 'two' }]])).toBe('one two')
  })

  it('is empty before anything was heard', () => {
    expect(saidText(results())).toBe('')
  })
})

describe('dictated', () => {
  /** The field with `|` at the caret, or `[…]` around the selection; what comes back has them around the words. */
  function put(field: string, said: string): string {
    const [start, end] = field.includes('|') ? [field.indexOf('|'), field.indexOf('|')] : [field.indexOf('['), field.indexOf(']') - 1]
    const { before, words, after } = dictated(placeAt(field.replace(/[|[\]]/g, ''), start, end), said)
    return `${before}[${words}]${after}`
  }

  it('fills an empty field', () => {
    expect(put('|', 'hello')).toBe('[hello]')
  })

  it('goes on at the end, a space between', () => {
    expect(put('Fix it|', 'and test')).toBe('Fix it [and test]')
    expect(put('Fix it |', 'now')).toBe('Fix it [now]')
    expect(put('Line\n|', 'next')).toBe('Line\n[next]')
  })

  it('writes at the start', () => {
    expect(put('|fix it', 'Please')).toBe('[Please] fix it')
    expect(put('|\nfix it', 'Please')).toBe('[Please]\nfix it')
  })

  it('writes between sentences and inside one', () => {
    expect(put('One.| Three.', 'Two.')).toBe('One. [Two.] Three.')
    expect(put('One. |Three.', 'Two.')).toBe('One. [Two.] Three.')
    expect(put('я хочу | завтра', 'Купить хлеб.')).toBe('я хочу [Купить хлеб.] завтра')
  })

  it('parts a word it is put into', () => {
    expect(put('work|tree', 'and')).toBe('work [and] tree')
  })

  it('writes over the selection, as typing does', () => {
    expect(put('Open [the old] file', 'a new')).toBe('Open [a new] file')
    expect(put('[All of it]', 'new')).toBe('[new]')
  })

  it('puts no space before punctuation', () => {
    expect(put('Fix it|, then stop', 'now')).toBe('Fix it [now], then stop')
    expect(put('Is it|?', 'done')).toBe('Is it [done]?')
    expect(put('(see |)', 'below')).toBe('(see [below])')
  })

  it('takes a dot with a letter after it for a name, not for punctuation', () => {
    expect(put('Open |.env', 'the file')).toBe('Open [the file] .env')
  })

  it('puts no space before words that begin with punctuation', () => {
    for (const mark of ['.', ',', '!', '?', ':', ';', '…']) expect(put('Auf German|', `${mark} In German.`)).toBe(`Auf German[${mark} In German.]`)
    expect(put('Auf German|', '.')).toBe('Auf German[.]')
    expect(put('Wait|', '...')).toBe('Wait[...]')
  })

  it('keeps the space before words that begin with a name after a dot', () => {
    expect(put('Look into|', '.tmp')).toBe('Look into [.tmp]')
    expect(put('Look into|', '.env first')).toBe('Look into [.env first]')
  })

  it('keeps to the inside of brackets and quotes', () => {
    expect(put('call (|)', 'later')).toBe('call ([later])')
    expect(put('say "|"', 'yes')).toBe('say "[yes]"')
    expect(put('скажи «|»', 'да')).toBe('скажи «[да]»')
  })

  it('stands apart from a quote that ended before it or begins after it', () => {
    expect(put('say "yes"| twice', 'to it')).toBe('say "yes" [to it] twice')
    expect(put('say |"yes"', 'only')).toBe('say [only] "yes"')
    expect(put('sag „ja“|', 'dazu')).toBe('sag „ja“ [dazu]')
  })

  it('leaves the field, the selected text too, as it was while nothing was heard', () => {
    expect(put('Fix it|', '')).toBe('Fix it[]')
    expect(put('Fix [it] now', '')).toBe('Fix [it] now')
  })
})

describe('dictationProblem', () => {
  it('says nothing about a stop the page asked for', () => {
    expect(dictationProblem('aborted')).toBeNull()
  })

  it('names a blocked microphone, a missing one, the network and silence', () => {
    expect(dictationProblem('not-allowed')).toBe('blocked')
    expect(dictationProblem('service-not-allowed')).toBe('blocked')
    expect(dictationProblem('audio-capture')).toBe('noMicrophone')
    expect(dictationProblem('network')).toBe('network')
    expect(dictationProblem('no-speech')).toBe('silence')
  })

  it('gives any other code a general failure', () => {
    expect(dictationProblem('language-not-supported')).toBe('failed')
  })
})

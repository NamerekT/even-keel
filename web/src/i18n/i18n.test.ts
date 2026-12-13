import { afterEach, describe, expect, it } from 'vitest'
import { en } from './en.js'
import { en as serverEn } from '../../../src/notice/en.js'
import { asNotice, notice } from '../../../src/notice/notice.js'
import { noticesRu } from './notices-ru.js'
import { fieldsEn } from './fields-en.js'
import { fieldsRu } from './fields-ru.js'
import { language, localized, pickLanguage, say, sayAtField, setAccountNames, setLanguage, t } from './index.js'
import { modelTitle } from '../ui/modelLabel.js'
import { overageRu } from './overage-ru.js'
import { plural } from './plural.js'
import { protectionMessages } from './protection.js'
import { ru } from './ru.js'
import { cliText } from '../layout/cliText.js'

afterEach(() => setLanguage('en'))

describe('pickLanguage', () => {
  it('takes the configured language over the browser', () => {
    expect(pickLanguage('en', ['ru-RU'])).toBe('en')
    expect(pickLanguage('ru', ['en-US'])).toBe('ru')
  })

  it('takes the first browser language the page knows', () => {
    expect(pickLanguage(null, ['ru-RU', 'en'])).toBe('ru')
    expect(pickLanguage(null, ['uk', 'RU'])).toBe('ru')
    expect(pickLanguage(null, ['de-DE', 'en-GB', 'ru'])).toBe('en')
  })

  it('falls back to English', () => {
    expect(pickLanguage(null, [])).toBe('en')
    expect(pickLanguage(null, ['de', 'fr'])).toBe('en')
  })
})

describe('setLanguage', () => {
  it('switches the messages', () => {
    setLanguage('ru')
    expect(language).toBe('ru')
    expect(t).toBe(ru)
    setLanguage('en')
    expect(t).toBe(en)
  })

  it('rebuilds localized values when the language changes', () => {
    const made: string[] = []
    const value = localized((each) => {
      made.push(each)
      return each
    })
    expect(value()).toBe('en')
    expect(value()).toBe('en')
    setLanguage('ru')
    expect(value()).toBe('ru')
    expect(made).toEqual(['en', 'ru'])
  })
})

describe('say', () => {
  const failed = notice('cleanup.syncFailed', {}, { cause: notice('sync.push', { remote: 'origin', main: 'master' }, { detail: 'rejected' }) })

  it('puts a server message into the page language, keeping the output of git as it is', () => {
    setLanguage('ru')
    expect(say(failed)).toBe('синхронизация главной ветки не удалась: не удалось отправить master в origin: rejected')
    setLanguage('en')
    expect(say(failed)).toBe('sync of the main branch failed: could not push master to origin: rejected')
  })

  it('shows a message saved as plain text before codes as it is', () => {
    setLanguage('ru')
    expect(say(asNotice('ABC-0: the worktree was kept'))).toBe('ABC-0: the worktree was kept')
  })

  it('names an account folder as the page names the account, in a cause too; an unknown value stays', () => {
    setAccountNames({ 'jane.roe': 'Work' })
    try {
      expect(say(notice('cliCheck.busy', { account: 'jane.roe' }))).toBe('the CLI check is running on the account Work; try again once it ends')
      expect(say(notice('cleanup.syncFailed', {}, { cause: notice('claude.signOutFailed', { account: 'jane.roe' }) }))).toBe(
        'sync of the main branch failed: could not sign out of Work',
      )
      expect(say(notice('claude.signOutFailed', { account: 'john.doe@example.com' }))).toBe('could not sign out of john.doe@example.com')
    } finally {
      setAccountNames({})
    }
  })

  it('names the model an account does not have as the page names the model, not by its id (BTN-2113)', () => {
    const refused = (model: string) => notice('chain.unknownModel', { task: 'ABC-1', model, agent: 'OpenCode', account: 'OpenCode Zen', known: [] })
    expect(say(refused('claude-opus-5-5'))).toBe('ABC-1 waits: the account OpenCode Zen does not have the model “Opus 5.5”')
    setLanguage('ru')
    expect(say(refused('latest:gpt-luna'))).toBe(`ABC-1 ждёт: у аккаунта OpenCode Zen нет модели «${modelTitle('latest:gpt-luna')}»`)
    expect(say(refused('latest:gpt-luna'))).not.toContain('latest:')
  })
})

describe('sayAtField', () => {
  const branch = notice('config.branch', { where: 'id-abc.branch', value: '"a..b"' })

  it('says a setting refused at its field by the value, without the path of the config (BTN-297)', () => {
    expect(sayAtField(branch)).toBe('"a..b" is not a branch name')
    setLanguage('ru')
    expect(sayAtField(branch)).toBe('"a..b" — не имя ветки')
    expect(sayAtField(notice('config.statusBoth', { project: 'id-abc', status: 'Done' }))).toBe('«Done» стоит и в «Статусы в работе», и в «Закрытые статусы»')
  })

  it('names no path of the config in any text at a field', () => {
    for (const texts of [fieldsEn, fieldsRu]) for (const render of Object.values(texts)) expect(String(render)).not.toMatch(/\bwhere\b|projects\[/)
  })

  it('names no path or key of the config in the texts of "Add a project"', () => {
    const leaves = (value: unknown): unknown[] => (typeof value === 'object' && value !== null ? Object.values(value).flatMap(leaves) : [value])
    // `unknown` values: a union of every code's render function cost the checker over a second (BTN-1832).
    const server = [...Object.entries<unknown>(serverEn), ...Object.entries<unknown>(noticesRu)].filter(([code]) => code.startsWith('wizard.')).map(([, render]) => render)
    // The parameters of a text (`p.key`) are values, not paths.
    for (const text of [...server, ...leaves(en.wizard), ...leaves(ru.wizard)])
      expect(String(text).replace(/\bp\.\w+/g, '')).not.toMatch(/\bwhere\b|projects\[|\.key\b|\bchain\.\w|trackerProject|mergeInto/)
  })

  it('says what has no text at a field as the server does', () => {
    const other = notice('config.feedPlace', { project: 'ABC', other: 'DEF' })
    expect(sayAtField(other)).toBe(say(other))
  })
})

describe('Russian address', () => {
  // Any parameter of a template: prints as "1", counts as 1, iterates once, and any field or call of it is itself.
  const stub: unknown = new Proxy(() => {}, {
    get: (_, key) =>
      key === Symbol.toPrimitive ? (hint: string) => (hint === 'number' ? 1 : '1')
      : key === Symbol.iterator ? function* () { yield stub }
      : key === 'length' ? 1
      : stub,
    apply: () => stub,
  })
  const pronoun = 'ты|тебя|тебе|тобой|твой|твоя|твоё|твою|твоего|твоей|твоему|твоим|твои|твоих'
  const imperative =
    'нажми|выбери|введи|укажи|открой|закрой|проверь|добавь|войди|выйди|верни|сохрани|поставь|смени|включи|выключи|отключи|подключи|' +
    'исправь|напиши|запусти|перезапусти|удали|измени|скачай|попробуй|подожди|создай|скопируй|вставь|убери|обнови|переключи|перейди|' +
    'настрой|посмотри|ответь|подтверди|установи|задай|загрузи|перенеси|отмени|пропусти|разреши|используй|сделай|приходи'
  const informal = new RegExp(`(?<![а-яё])(?:${pronoun}|${imperative})(?![а-яё])`, 'iu')
  // Jokes and dialogues keep "ты" on purpose: the voice of a character (docs/web/language.md, "Language").
  const jokes = ['home.memes.', 'project.idle.', 'basement.']

  // A template counts by its source, which holds the literals of every branch, and by what it gives, which holds the
  // texts it puts together; a template that cannot take the stub (a lookup by a parameter) counts by its source alone.
  const result = (template: (...parameters: unknown[]) => unknown): unknown => {
    try {
      return template(stub, stub, stub, stub)
    } catch {
      return undefined
    }
  }
  const strings = (value: unknown, path: string, depth = 0): [string, string][] => {
    if (typeof value === 'string') return [[path, value]]
    if (value === stub || depth > 4) return []
    if (typeof value === 'function') return [[path, String(value)], ...strings(result(value as () => unknown), path, depth + 1)]
    if (typeof value === 'object' && value !== null)
      return Object.entries(value).flatMap(([key, each]) => strings(each, `${path}${path === '' ? '' : '.'}${key}`, depth))
    return []
  }

  it('speaks to the user on «вы», outside jokes and dialogues', () => {
    setLanguage('ru')
    const texts = [
      ...strings(ru, ''),
      ...strings(fieldsRu, 'fields'),
      ...strings(overageRu, 'overage'),
      ...strings(protectionMessages(), 'protection'),
      ...strings(cliText(), 'cli'),
    ]
    expect(texts.length).toBeGreaterThan(1000)
    expect(texts.filter(([path, text]) => informal.test(text) && !jokes.some((joke) => `${path}.`.startsWith(joke)))).toEqual([])
  })

  it('still finds «ты» in the jokes, so the allow-list is by key and not by luck', () => {
    expect(strings(ru.home.memes, 'home.memes').some(([, text]) => informal.test(text))).toBe(true)
  })
})

describe('plural', () => {
  it('picks the Russian form by the last digits', () => {
    const forms = { one: 'запуск', few: 'запуска', many: 'запусков', other: 'запуска' }
    expect([0, 1, 2, 4, 5, 11, 12, 14, 21, 22, 25, 101, 111, 112].map((count) => plural('ru', count, forms))).toEqual([
      'запусков',
      'запуск',
      'запуска',
      'запуска',
      'запусков',
      'запусков',
      'запусков',
      'запусков',
      'запуск',
      'запуска',
      'запусков',
      'запуск',
      'запусков',
      'запусков',
    ])
  })

  it('picks the English form', () => {
    expect([0, 1, 2].map((count) => plural('en', count, { one: 'run', other: 'runs' }))).toEqual(['runs', 'run', 'runs'])
  })

  it('counts with the dictionaries', () => {
    expect(ru.chain.tasks(3)).toBe('3 задачи')
    expect(en.chain.tasks(1)).toBe('1 task')
    expect(en.chain.tasks(3)).toBe('3 tasks')
  })
})

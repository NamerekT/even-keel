import { BrowserRefused } from './engine.js'

export const MAX_STEPS = 20
const ACTIONS = ['click', 'type', 'press', 'select', 'scroll', 'hover', 'attach', 'wait', 'back', 'reload'] as const
/** The files one step attaches, at most. */
export const MAX_FILES = 20
const WAIT_MS = 10_000
const MAX_WAIT_MS = 30_000
const SCROLLS = ['down', 'up', 'top', 'bottom'] as const

export type Scroll = (typeof SCROLLS)[number]

/** One step of `tab_act`, checked. `on` — a ref of the list or a selector. */
export type Step =
  | { do: 'click' | 'hover'; on: string }
  | { do: 'type' | 'select'; on: string; text: string }
  /** `secret` — the name of a kept secret: its value never comes back to the session. */
  | { do: 'type'; on: string; secret: string }
  | { do: 'press'; on?: string; key: string }
  | { do: 'scroll'; on: string }
  | { do: 'scroll'; to: Scroll }
  /** `files` — as the session named them, real paths once `withFiles` has checked them. */
  | { do: 'attach'; on: string; files: string[] }
  | { do: 'wait'; for: { text: string } | { gone: string } | { url: string } | { on: string } | undefined; ms: number }
  | { do: 'back' | 'reload' }

const REF = /^(?:f\d+)?e\d+$/
/** As `secret_request` takes it. */
const SECRET_NAME = /^[A-Za-z0-9._-]{1,64}$/

/** Whether `on` is a ref of the list and not a selector. */
export const isRef = (on: string) => REF.test(on)

export const STEP_SCHEMA = {
  type: 'object',
  properties: {
    do: { type: 'string', enum: [...ACTIONS] },
    on: { type: 'string', description: 'the element: a ref of the list (e12) or a CSS or text= selector' },
    text: { type: 'string', description: 'type: replaces what the field holds; select: the option; press: the key, as Enter or ControlOrMeta+a; wait: the text to appear; scroll without on: down, up, top or bottom' },
    secret: { type: 'string', description: 'type, instead of text: the name of a kept secret' },
    files: { type: 'array', items: { type: 'string' }, description: "attach: paths of files in this session's folder; on is the file field or the button that asks for a file" },
    gone: { type: 'string', description: 'wait: the text to disappear' },
    url: { type: 'string', description: 'wait: a part of the address to come' },
    ms: { type: 'integer', description: `wait: the longest wait, ${WAIT_MS} by default, ${MAX_WAIT_MS} at most; alone — just this pause` },
  },
  required: ['do'],
  additionalProperties: false,
} as const

/** The steps of a call; a list sent as text is read too, since a client without the tool's schema sends it so. */
export function stepsOf(raw: unknown): Step[] {
  let list = raw
  if (typeof raw === 'string') {
    try {
      list = JSON.parse(raw)
    } catch {
      throw new BrowserRefused('steps must be a list of steps')
    }
  }
  if (typeof list === 'object' && list !== null && !Array.isArray(list)) list = [list]
  if (!Array.isArray(list) || list.length === 0) throw new BrowserRefused('steps must be a list of at least one step')
  if (list.length > MAX_STEPS) throw new BrowserRefused(`at most ${MAX_STEPS} steps a call: nothing was done`)
  return list.map((each, index) => stepOf(each, index + 1))
}

function stepOf(raw: unknown, number: number): Step {
  // Never with the step's text: it may be a password.
  const wrong = (why: string) => new BrowserRefused(`step ${number}: ${why}; nothing was done`)
  if (typeof raw !== 'object' || raw === null) throw wrong('it is not an object with "do"')
  const step = raw as Record<string, unknown>
  const field = (name: string): string | undefined => {
    const value = step[name]
    if (value === undefined || value === null) return undefined
    if (typeof value !== 'string' && typeof value !== 'number') throw wrong(`${name} must be text`)
    return String(value)
  }
  const needed = (name: string, value = field(name)): string => {
    if (value === undefined || (value.trim() === '' && step.do !== 'type')) throw wrong(`${String(step.do)} needs ${name}`)
    return value
  }
  const action = ACTIONS.find((each) => each === step.do)
  const on = field('on')?.trim()
  const secret = field('secret')?.trim()
  switch (action) {
    case 'click':
    case 'hover':
      return { do: action, on: needed('on', on) }
    case 'type':
    case 'select':
      if (on === undefined || on === '') throw wrong(`${action} needs on`)
      if (secret !== undefined && secret !== '') {
        if (action !== 'type') throw wrong(`${action} takes no secret`)
        if ((field('text') ?? '') !== '') throw wrong('type takes text or secret, not both')
        // Not repeated: it may be a password put there by mistake.
        if (!SECRET_NAME.test(secret)) throw wrong('secret is the name of a kept secret: letters, digits, dots, dashes and underscores')
        return { do: action, on, secret }
      }
      return { do: action, on, text: needed('text') }
    case 'press':
      return { do: action, key: needed('text'), ...(on !== undefined && on !== '' && { on }) }
    case 'scroll': {
      if (on !== undefined && on !== '') return { do: action, on }
      const to = SCROLLS.find((each) => each === (field('text') ?? 'down'))
      if (to === undefined) throw wrong(`scroll goes ${SCROLLS.join(', ')}, or to an element with on`)
      return { do: action, to }
    }
    case 'attach': {
      const files = typeof step.files === 'string' ? [step.files] : step.files
      if (!Array.isArray(files) || files.length === 0 || !files.every((each) => typeof each === 'string' && each.trim() !== '')) throw wrong('attach needs files, a list of paths')
      if (files.length > MAX_FILES) throw wrong(`at most ${MAX_FILES} files a step`)
      return { do: action, on: needed('on', on), files: files as string[] }
    }
    case 'wait':
      return waitOf(field, on, wrong)
    case 'back':
    case 'reload':
      return { do: action }
    default:
      throw wrong(`"do" must be one of ${ACTIONS.join(', ')}`)
  }
}

function waitOf(field: (name: string) => string | undefined, on: string | undefined, wrong: (why: string) => BrowserRefused): Step {
  const wanted = { text: field('text'), gone: field('gone'), url: field('url'), on }
  const given = Object.entries(wanted).filter(([, value]) => value !== undefined && value !== '')
  if (given.length > 1) throw wrong('wait takes one of text, gone, url and on')
  const raw = field('ms')
  if (raw === undefined && given.length === 0) throw wrong('wait needs text, gone, url, on or ms')
  const ms = raw === undefined ? WAIT_MS : Number(raw)
  if (!Number.isFinite(ms) || ms < 0) throw wrong('ms must be a number of milliseconds')
  const target = given.length === 0 ? undefined : ({ [given[0]![0]]: given[0]![1]! } as { text: string })
  return { do: 'wait', for: target, ms: Math.min(ms, MAX_WAIT_MS) }
}

/** The step named in an answer, without what was typed or chosen. */
export function stepName(step: Step): string {
  if (step.do === 'press') return `press ${step.key}${step.on === undefined ? '' : ` on ${step.on}`}`
  if (step.do === 'wait') {
    if (step.for === undefined) return `wait ${step.ms} ms`
    const [kind, value] = Object.entries(step.for)[0]!
    return `wait for ${kind} ${JSON.stringify(value)}`
  }
  if ('secret' in step) return `type the secret ${step.secret} in ${step.on}`
  if ('on' in step && step.on !== undefined) return `${step.do} ${step.on}`
  return 'to' in step ? `scroll ${step.to}` : step.do
}

/** Why the library could not do a step, in its words that are safe to repeat: its log holds the typed text (`fill("…")`). */
export function reasonOf(error: unknown): string {
  // eslint-disable-next-line no-control-regex
  const message = (error instanceof Error ? error.message : String(error)).replace(/\u001b\[\d+m/g, '')
  const last = (pattern: RegExp) => [...message.matchAll(pattern)].at(-1)
  const covered = last(/^\s*-?\s*(<.*>) (?:from (<.*>) subtree )?intercepts pointer events$/gm)
  if (covered !== undefined) return `another element covers it: ${covered[1]!.slice(0, 160)}`
  const strict = /strict mode violation: .* resolved to (\d+) elements/.exec(message)
  if (strict !== null) return `the selector finds ${strict[1]} elements; name one by its ref`
  if (/did not find some options/.test(message)) return 'the list has no such option'
  const state = last(/element is (not visible|not enabled|not stable|not editable|outside of the viewport)/g)
  if (state !== undefined) return `the element is ${state[1]}`
  if (/not an <input>|does not have a role allowing|Input of type "[a-z-]+" cannot be filled/.test(message)) return 'the element is no text field'
  if (/not a <select>/i.test(message)) return 'the element is no list of options; click it and then its option'
  if (/Unknown key/.test(message)) return 'there is no such key; use names such as Enter, Tab, ArrowDown, ControlOrMeta+a'
  if (/while parsing|is not a valid|Unknown engine/.test(message)) return 'the selector cannot be read'
  const net = /net::(ERR_[A-Z_]+)/.exec(message)
  if (net !== null) return net[1]!
  if (/has been closed|Target crashed|Target closed/.test(message)) return 'the tab is closed'
  if (/Timeout \d+ms exceeded/.test(message)) return 'the element was not found in time'
  return 'the browser refused it'
}

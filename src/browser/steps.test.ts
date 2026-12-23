import { describe, expect, it } from 'vitest'
import { MAX_FILES, MAX_STEPS, reasonOf, stepName, stepsOf } from './steps.js'

describe('stepsOf', () => {
  it('reads every kind of step', () => {
    expect(
      stepsOf([
        { do: 'click', on: ' e1 ' },
        { do: 'type', on: 'e2', text: '' },
        { do: 'type', on: 'e2', text: 12 },
        { do: 'press', text: 'Enter' },
        { do: 'press', on: 'e2', text: 'Tab' },
        { do: 'select', on: 'e3', text: 'B' },
        { do: 'scroll' },
        { do: 'scroll', text: 'bottom' },
        { do: 'scroll', on: 'e9' },
        { do: 'wait', text: 'Saved' },
        { do: 'wait', ms: 200 },
        { do: 'wait', gone: 'Loading', ms: 999_999 },
        { do: 'back' },
      ]),
    ).toEqual([
      { do: 'click', on: 'e1' },
      { do: 'type', on: 'e2', text: '' },
      { do: 'type', on: 'e2', text: '12' },
      { do: 'press', key: 'Enter' },
      { do: 'press', key: 'Tab', on: 'e2' },
      { do: 'select', on: 'e3', text: 'B' },
      { do: 'scroll', to: 'down' },
      { do: 'scroll', to: 'bottom' },
      { do: 'scroll', on: 'e9' },
      { do: 'wait', for: { text: 'Saved' }, ms: 10_000 },
      { do: 'wait', for: undefined, ms: 200 },
      { do: 'wait', for: { gone: 'Loading' }, ms: 30_000 },
      { do: 'back' },
    ])
  })

  it('takes the name of a kept secret instead of a text, only to type it', () => {
    expect(stepsOf([{ do: 'type', on: '#pw', secret: ' shop-password ' }])).toEqual([{ do: 'type', on: '#pw', secret: 'shop-password' }])
    expect(stepsOf([{ do: 'type', on: '#pw', text: '', secret: 'shop-password' }])).toEqual([{ do: 'type', on: '#pw', secret: 'shop-password' }])
    expect(() => stepsOf([{ do: 'type', on: '#pw', text: 'a', secret: 'b' }])).toThrow('step 1: type takes text or secret, not both; nothing was done')
    expect(() => stepsOf([{ do: 'type', on: '#pw', secret: 'my secret' }])).toThrow('secret is the name of a kept secret')
    expect(() => stepsOf([{ do: 'select', on: '#pw', secret: 'b' }])).toThrow('select takes no secret')
    expect(stepName({ do: 'type', on: '#pw', secret: 'shop-password' })).toBe('type the secret shop-password in #pw')
  })

  it('takes the files to attach, one of them as text too', () => {
    expect(stepsOf([{ do: 'attach', on: 'e1', files: ['a.png', ' docs/b.pdf'] }])).toEqual([{ do: 'attach', on: 'e1', files: ['a.png', ' docs/b.pdf'] }])
    expect(stepsOf([{ do: 'attach', on: 'e1', files: 'a.png' }])).toEqual([{ do: 'attach', on: 'e1', files: ['a.png'] }])
    expect(() => stepsOf([{ do: 'attach', files: ['a.png'] }])).toThrow('step 1: attach needs on; nothing was done')
    expect(() => stepsOf([{ do: 'attach', on: 'e1' }])).toThrow('attach needs files')
    expect(() => stepsOf([{ do: 'attach', on: 'e1', files: ['a.png', 3] }])).toThrow('attach needs files')
    expect(() => stepsOf([{ do: 'attach', on: 'e1', files: Array.from({ length: MAX_FILES + 1 }, () => 'a') }])).toThrow(`at most ${MAX_FILES} files`)
    expect(stepName({ do: 'attach', on: 'e1', files: ['C:/work/a.png'] })).toBe('attach e1')
  })

  it('reads a list sent as text and a single step', () => {
    expect(stepsOf('[{"do":"reload"}]')).toEqual([{ do: 'reload' }])
    expect(stepsOf({ do: 'reload' })).toEqual([{ do: 'reload' }])
  })

  it.each([
    [undefined, /list of at least one step/],
    [[], /list of at least one step/],
    ['not json', /must be a list/],
    [Array.from({ length: MAX_STEPS + 1 }, () => ({ do: 'back' })), /at most 20 steps/],
    [[{ do: 'fly' }], /step 1: "do" must be one of click/],
    [[{ do: 'back' }, { do: 'click' }], /step 2: click needs on; nothing was done/],
    [[{ do: 'type', on: 'e1' }], /type needs text/],
    [[{ do: 'wait' }], /wait needs text, gone, url, on or ms/],
    [[{ do: 'wait', text: 'a', url: 'b' }], /one of/],
    [[{ do: 'scroll', text: 'left' }], /scroll goes down/],
  ])('refuses %j', (raw, why) => {
    expect(() => stepsOf(raw)).toThrow(why)
  })

  it('never repeats the typed text, neither in a refusal nor in the name of a step', () => {
    expect(() => stepsOf([{ do: 'type', text: 'hunter2' }])).toThrow(/^(?!.*hunter2).*$/)
    expect(stepName({ do: 'type', on: 'e1', text: 'hunter2' })).toBe('type e1')
    expect(stepName({ do: 'select', on: 'e1', text: 'hunter2' })).toBe('select e1')
  })
})

describe('reasonOf', () => {
  it.each([
    ['locator.click: Timeout 5000ms exceeded.\nCall log:\n  - waiting for x\n    - element is not enabled\n', 'the element is not enabled'],
    ['Timeout 5000ms exceeded.\n  -   <div class="ov">over</div> intercepts pointer events\n', 'another element covers it: <div class="ov">over</div>'],
    ["strict mode violation: locator('button') resolved to 2 elements:", 'the selector finds 2 elements; name one by its ref'],
    ['page.goto: net::ERR_CONNECTION_REFUSED at http://x/', 'ERR_CONNECTION_REFUSED'],
    ['locator.fill: Timeout 5000ms exceeded.\n - fill("topsecret")', 'the element was not found in time'],
    ['something with topsecret', 'the browser refused it'],
  ])('%j', (message, reason) => {
    expect(reasonOf(new Error(message))).toBe(reason)
  })
})

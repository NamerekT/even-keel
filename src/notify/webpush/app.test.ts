import { describe, expect, it } from 'vitest'
import { AppPushes } from './app.js'
import { deviceIdOf } from './devices.js'
import type { PushPayload } from './kind.js'

const APP = '0b7f6a52-7a3e-4d5c-9a41-2f1f3f0f9a11'
const ID = deviceIdOf(`app:${APP}`)
const payload = (fields: Partial<PushPayload> = {}): PushPayload => ({ title: 'shop-app · SHOP-142', body: 'q', path: '/', urgent: true, buttons: [], act: null, tag: 't1', at: '2026-12-08T10:00:00.000Z', silent: false, ...fields })

function setup(known: () => boolean = () => true) {
  let now = 0
  const pushes = new AppPushes(known, () => now)
  const got: PushPayload[] = []
  const open = () => pushes.join(APP, (frame) => got.push(JSON.parse(frame.split('data: ')[1]!) as PushPayload))
  return { pushes, got, open, pass: (ms: number) => (now += ms) }
}

describe('AppPushes', () => {
  it('sends to the open page of that app only, as an appPush event', () => {
    const { pushes, got, open } = setup()
    open()
    const frames: string[] = []
    pushes.join('another-app-0000000000', (frame) => frames.push(frame))
    pushes.send(ID, payload())
    expect(got.map((each) => each.title)).toEqual(['shop-app · SHOP-142'])
    expect(frames).toEqual([])
    pushes.join(APP, (frame) => frames.push(frame))
    pushes.send(ID, payload())
    expect(frames[0]).toMatch(/^event: appPush\ndata: \{/)
  })

  it('keeps what came while the app was away, the last of each tag, and hands it over once', () => {
    const { pushes, got, open } = setup()
    pushes.send(ID, payload({ body: 'old' }))
    pushes.send(ID, payload({ body: 'new' }))
    pushes.send(ID, payload({ tag: 't2', body: 'other' }))
    open()()
    expect(got.map((each) => each.body)).toEqual(['new', 'other'])
    open()
    expect(got).toHaveLength(2)
  })

  it('drops a question answered before the app saw it, and keeps the end of one it had shown', () => {
    const { pushes, got, open } = setup()
    pushes.send(ID, payload())
    pushes.send(ID, payload({ silent: true, body: 'Answered' }))
    pushes.send(ID, payload({ tag: 'shown', silent: true, body: 'Answered' }))
    open()
    expect(got.map((each) => each.tag)).toEqual(['shown'])
  })

  it('gives nothing older than a day and nothing to an app turned off meanwhile', () => {
    const late = setup()
    late.pushes.send(ID, payload())
    late.pass(24 * 3600_000 + 1)
    late.open()
    expect(late.got).toEqual([])
    const off = setup(() => false)
    off.pushes.send(ID, payload())
    off.open()
    expect(off.got).toEqual([])
  })
})

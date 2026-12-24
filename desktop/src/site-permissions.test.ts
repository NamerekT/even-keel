import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { siteKey, SitePermissions, thingsAsked, type SiteQuestion } from './site-permissions.js'

const MEET = 'https://meet.example.com'

let folder: string
let path: string
let asked: SiteQuestion[]
let answers: (boolean | null)[]

beforeEach(() => {
  folder = mkdtempSync(join(tmpdir(), 'even-keel-sites-'))
  path = join(folder, 'site-permissions.json')
  asked = []
  answers = []
})
afterEach(() => rmSync(folder, { recursive: true, force: true }))

const make = () => new SitePermissions(path)
const ask = (question: SiteQuestion) => {
  asked.push(question)
  return Promise.resolve(answers.shift() ?? null)
}
const inSight = () => Promise.resolve(true)

describe('thingsAsked', () => {
  it('names the devices of a media request and the location, exact or not', () => {
    expect(thingsAsked('media', ['audio', 'video'])).toEqual(['camera', 'microphone'])
    expect(thingsAsked('media', ['audio'])).toEqual(['microphone'])
    expect(thingsAsked('geolocation')).toEqual(['location'])
    expect(thingsAsked('geolocation-approximate')).toEqual(['location'])
  })

  it('is empty for what nobody is asked about', () => {
    for (const permission of ['notifications', 'display-capture', 'usb']) expect(thingsAsked(permission, ['video'])).toEqual([])
    expect(thingsAsked('media', ['unknown'])).toEqual([])
    expect(thingsAsked('media')).toEqual([])
  })
})

describe('siteKey', () => {
  it('is the origin of a site, and both origins for a site inside another', () => {
    expect(siteKey(`${MEET}/`, `${MEET}/room?a=1`)).toBe(MEET)
    expect(siteKey(MEET, 'https://news.example.org/')).toBe(`${MEET} https://news.example.org`)
  })

  it('is none for a frame with no site of its own', () => {
    expect(siteKey('null', MEET)).toBe(null)
    expect(siteKey('about:srcdoc', MEET)).toBe(null)
    expect(siteKey(MEET, 'about:blank')).toBe(null)
  })
})

describe('SitePermissions', () => {
  it('asks once and keeps the answer, over a restart too', async () => {
    const sites = make()
    answers = [true]
    expect(sites.has('p1', MEET, ['camera'])).toBe(false)
    expect(await sites.request('p1', MEET, ['camera'], inSight, ask)).toBe(true)
    expect(await sites.request('p1', MEET, ['camera'], inSight, ask)).toBe(true)
    expect(asked).toEqual([{ site: MEET, things: ['camera'] }])
    expect(make().has('p1', MEET, ['camera'])).toBe(true)
  })

  it('keeps a refusal as well', async () => {
    const sites = make()
    answers = [false]
    expect(await sites.request('p1', MEET, ['location'], inSight, ask)).toBe(false)
    expect(await make().request('p1', MEET, ['location'], inSight, ask)).toBe(false)
    expect(asked).toHaveLength(1)
  })

  it('keeps the answers of projects and sites apart', async () => {
    const sites = make()
    answers = [true, false, false]
    await sites.request('p1', MEET, ['camera'], inSight, ask)
    expect(await sites.request('p2', MEET, ['camera'], inSight, ask)).toBe(false)
    expect(await sites.request('p1', 'https://news.example.org', ['camera'], inSight, ask)).toBe(false)
    expect(asked).toHaveLength(3)
  })

  it('asks only about what has no answer, and gives nothing when a part is refused', async () => {
    const sites = make()
    answers = [true, false]
    await sites.request('p1', MEET, ['camera'], inSight, ask)
    expect(await sites.request('p1', MEET, ['camera', 'microphone'], inSight, ask)).toBe(false)
    expect(asked[1]!.things).toEqual(['microphone'])
    expect(await sites.request('p1', MEET, ['camera', 'microphone'], inSight, ask)).toBe(false)
    expect(sites.has('p1', MEET, ['camera'])).toBe(true)
    expect(asked).toHaveLength(2)
  })

  it('asks one question at a time, and a repeat of it takes the same answer', async () => {
    const sites = make()
    let open = 0
    const slow = async (question: SiteQuestion) => {
      asked.push(question)
      expect(++open).toBe(1)
      await new Promise((done) => setTimeout(done, 5))
      open--
      return true
    }
    const all = [sites.request('p1', MEET, ['camera'], inSight, slow), sites.request('p1', MEET, ['camera'], inSight, slow), sites.request('p1', MEET, ['location'], inSight, slow)]
    expect(await Promise.all(all)).toEqual([true, true, true])
    expect(asked).toHaveLength(2)
  })

  it('waits for the tab to be in sight and holds nobody else meanwhile', async () => {
    const sites = make()
    answers = [true, true]
    let show = (_seen: boolean) => {}
    const hidden = sites.request('p1', MEET, ['camera'], () => new Promise((done) => (show = done)), ask)
    expect(await sites.request('p1', 'https://news.example.org', ['camera'], inSight, ask)).toBe(true)
    expect(asked).toHaveLength(1)
    show(true)
    expect(await hidden).toBe(true)
  })

  it('refuses and keeps nothing when the site went away or nobody was asked', async () => {
    const sites = make()
    expect(await sites.request('p1', MEET, ['camera'], () => Promise.resolve(false), ask)).toBe(false)
    expect(asked).toHaveLength(0)
    answers = [null, true]
    expect(await sites.request('p1', MEET, ['camera'], inSight, ask)).toBe(false)
    expect(await sites.request('p1', MEET, ['camera'], inSight, ask)).toBe(true)
  })

  it('goes on after a question that failed', async () => {
    const sites = make()
    expect(await sites.request('p1', MEET, ['camera'], inSight, () => Promise.reject(new Error('no window')))).toBe(false)
    answers = [true]
    expect(await sites.request('p1', MEET, ['camera'], inSight, ask)).toBe(true)
  })

  it('forgets the answers of one project', async () => {
    const sites = make()
    answers = [true, true]
    await sites.request('p1', MEET, ['camera'], inSight, ask)
    await sites.request('p2', MEET, ['camera'], inSight, ask)
    sites.forget('p1')
    expect(make().has('p1', MEET, ['camera'])).toBe(false)
    expect(make().has('p2', MEET, ['camera'])).toBe(true)
  })

  it('tells the answers of the site a tab is at, those of the sites inside it too', async () => {
    const sites = make()
    answers = [false, true, true, true]
    await sites.request('p1', MEET, ['camera'], inSight, ask)
    await sites.request('p1', `https://maps.example.net ${MEET}`, ['location'], inSight, ask)
    await sites.request('p1', `${MEET} https://news.example.org`, ['camera'], inSight, ask)
    await sites.request('p2', MEET, ['microphone'], inSight, ask)
    expect(sites.answered('p1', `${MEET}/room?a=1`)).toEqual([
      { site: MEET, thing: 'camera', allowed: false },
      { site: `https://maps.example.net ${MEET}`, thing: 'location', allowed: true },
    ])
    expect(sites.answered('p1', 'https://maps.example.net/')).toEqual([])
    expect(sites.answered('p1', 'about:blank')).toEqual([])
  })

  it('changes one answer and leaves the others, over a restart too', async () => {
    const sites = make()
    answers = [false]
    await sites.request('p1', MEET, ['camera', 'microphone'], inSight, ask)
    sites.change('p1', MEET, 'camera', true)
    expect(await make().request('p1', MEET, ['camera'], inSight, ask)).toBe(true)
    expect(await make().request('p1', MEET, ['microphone'], inSight, ask)).toBe(false)
    expect(asked).toHaveLength(1)
  })

  it('asks again about a forgotten answer alone', async () => {
    const sites = make()
    answers = [true, true]
    await sites.request('p1', MEET, ['camera', 'microphone'], inSight, ask)
    sites.change('p1', MEET, 'camera', null)
    expect(make().answered('p1', MEET)).toEqual([{ site: MEET, thing: 'microphone', allowed: true }])
    expect(await sites.request('p1', MEET, ['camera', 'microphone'], inSight, ask)).toBe(true)
    expect(asked[1]!.things).toEqual(['camera'])
  })

  it('has nothing for no site and for nothing asked', () => {
    expect(make().has('p1', null, ['camera'])).toBe(false)
    expect(make().has('p1', MEET, [])).toBe(false)
  })

  it('starts anew from a file it cannot read, and takes only answers from it', () => {
    writeFileSync(path, '{"p1":')
    expect(make().has('p1', MEET, ['camera'])).toBe(false)
    writeFileSync(path, JSON.stringify({ p1: { [MEET]: { camera: 'yes', microphone: true } }, p2: null }))
    expect(make().has('p1', MEET, ['camera'])).toBe(false)
    expect(make().has('p1', MEET, ['microphone'])).toBe(true)
  })
})

import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import type { MachinePage } from '../../../src/state.js'
import { t } from '../i18n/index.js'
import { VersionBands } from './MachinePage.js'

const text = t.machinePage
const HUB_COMMIT = '0123456789abcdef0123456789abcdef01234567'

const pageOf = (about: Partial<NonNullable<MachinePage['about']>>): MachinePage => ({
  id: 'machine-1',
  own: false,
  hubVersion: '0.4.0',
  about: { api: 1, ...about },
  build: { gap: 'protocol', hub: { evenKeel: '0.4.0' }, hubApi: 2, update: false },
}) as unknown as MachinePage

const html = (page: MachinePage): string =>
  renderToStaticMarkup(createElement(VersionBands, { page, reload: () => {} })).replaceAll('&#x27;', "'").replaceAll('&quot;', '"')

describe('the bands of a machine on another protocol (BTN-1945)', () => {
  it('says the machine moves by itself when it can, with the manual install as a fallback', () => {
    const markup = html(pageOf({ evenKeel: '0.3.9' }))
    expect(markup).toContain(text.otherProtocol(1, 2, true))
    expect(markup).toContain('even-keel update 0.4.0')
  })

  it('never promises a container moves by itself: the band ends at the hub\'s build, the Compose steps follow', () => {
    const markup = html(pageOf({ evenKeel: '0.3.9', container: true, follow: { to: '0.4.0', stuck: 'manual' } }))
    expect(markup).toContain(text.otherProtocol(1, 2, false))
    expect(markup).not.toContain(text.otherProtocol(1, 2, true))
    expect(markup).toContain('EVEN_KEEL_IMAGE_TAG=0.4.0')
    expect(markup.match(/ui-band /g)).toHaveLength(1)
  })

  it('puts a stuck checkout\'s reason into the same band instead of a second one that contradicts it', () => {
    const markup = html(pageOf({ commit: 'f'.repeat(40), follow: { to: HUB_COMMIT, stuck: 'manual' } }))
    expect(markup).toContain(text.otherProtocol(1, 2, false))
    expect(markup).toContain(text.follow.manual('0123456'))
    expect(markup.match(/ui-band /g)).toHaveLength(1)
    expect(markup).not.toContain('even-keel update')
  })

  it('keeps the stuck band alone for a machine on the hub\'s protocol', () => {
    const page = pageOf({ commit: 'f'.repeat(40), follow: { to: HUB_COMMIT, stuck: 'dirty' } })
    const markup = html({ ...page, build: { ...page.build!, gap: 'build' } })
    expect(markup).toContain(text.follow.dirty('0123456'))
    expect(markup).not.toContain(text.otherProtocol(1, 2, false))
  })
})

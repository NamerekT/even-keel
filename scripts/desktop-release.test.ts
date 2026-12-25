import { describe, expect, it } from 'vitest'
import { filesOf, isSource, planOf, previousOf, sourceIn, withSource, type Release } from './desktop-release.js'

const release = (tag: string, version?: string, over: Partial<Release> = {}): Release => ({ tag, prerelease: tag.includes('-'), assets: version === undefined ? [] : filesOf(version), ...over })

describe('previousOf', () => {
  it('is the release before the tag that has the app, whatever order they come in', () => {
    const releases = [release('v0.5.0', '0.2.0'), release('v0.5.2', '0.2.1'), release('v0.5.1', '0.2.0'), release('v0.5.3')]
    expect(previousOf('v0.5.4', releases)).toEqual({ tag: 'v0.5.2', version: '0.2.1' })
  })

  it('leaves out the candidates, the tag itself and what came after it', () => {
    const releases = [release('v0.6.0-rc.1', '0.3.0-rc.1'), release('v0.6.0', '0.3.0'), release('v0.6.1', '0.3.1'), release('v0.5.0', '0.2.0')]
    expect(previousOf('v0.6.0', releases)).toEqual({ tag: 'v0.5.0', version: '0.2.0' })
  })

  it('leaves out a release with a part of the files', () => {
    expect(previousOf('v0.5.1', [release('v0.5.0', '0.2.0', { assets: ['Even-Keel-Setup-0.2.0.exe'] })])).toBeNull()
  })
})

describe('planOf', () => {
  const previous = { tag: 'v0.5.0', version: '0.2.0', source: 'aaa' }

  it('builds the first installer in the version of the package', () => {
    expect(planOf({ tag: 'v0.5.0', packaged: '0.2.0', source: 'aaa', previous: null })).toEqual({ kind: 'build', version: '0.2.0' })
  })

  it('takes the files of the release before when the app is the same', () => {
    expect(planOf({ tag: 'v0.5.1', packaged: '0.2.0', source: 'aaa', previous })).toEqual({ kind: 'copy', from: 'v0.5.0', version: '0.2.0' })
    expect(planOf({ tag: 'v0.6.0-rc.1', packaged: '0.2.0', source: 'aaa', previous })).toEqual({ kind: 'copy', from: 'v0.5.0', version: '0.2.0' })
  })

  it('raises the version of a changed app that nobody raised', () => {
    expect(planOf({ tag: 'v0.5.1', packaged: '0.2.0', source: 'bbb', previous })).toEqual({ kind: 'build', version: '0.2.1' })
    expect(planOf({ tag: 'v0.5.2', packaged: '0.2.0', source: 'ccc', previous: { ...previous, version: '0.2.9' } })).toEqual({ kind: 'build', version: '0.2.10' })
  })

  it('keeps a version raised by hand', () => {
    expect(planOf({ tag: 'v0.6.0', packaged: '0.3.0', source: 'bbb', previous })).toEqual({ kind: 'build', version: '0.3.0' })
  })

  it('gives a candidate a version below the release it leads to', () => {
    expect(planOf({ tag: 'v0.6.0-rc.2', packaged: '0.3.0', source: 'bbb', previous })).toEqual({ kind: 'build', version: '0.3.0-rc.2' })
    expect(planOf({ tag: 'v0.5.0-rc.1', packaged: '0.2.0', source: 'aaa', previous: null })).toEqual({ kind: 'build', version: '0.2.0-rc.1' })
  })

  it('builds when the files before do not say what they were made of', () => {
    expect(planOf({ tag: 'v0.5.1', packaged: '0.2.0', source: 'aaa', previous: { ...previous, source: null } })).toEqual({ kind: 'build', version: '0.2.1' })
  })
})

it('keeps what the installer was made of in latest.yml', () => {
  const yml = "version: 0.2.0\npath: Even-Keel-Setup-0.2.0.exe\nreleaseDate: '2026-01-01T00:00:00.000Z'\n"
  expect(sourceIn(yml)).toBeNull()
  expect(sourceIn(withSource(yml, 'abc123'))).toBe('abc123')
  expect(sourceIn(withSource(yml, 'abc123').replaceAll('\n', '\r\n'))).toBe('abc123')
  expect(withSource(yml, 'abc123').startsWith(yml)).toBe(true)
})

it('takes no test and no text of the service for a change of the app', () => {
  const paths = ['desktop/src/main.ts', 'desktop/src/hub.test.ts', 'desktop/src/site-passkeys.fixture.ts', 'src/notice/en.ts', 'src/notice/en-notify.ts', 'src/notice/notice.ts', 'src/browser/engine.ts']
  expect(paths.filter(isSource)).toEqual(['desktop/src/main.ts', 'src/notice/notice.ts', 'src/browser/engine.ts'])
})

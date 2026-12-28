import { describe, expect, it } from 'vitest'
import { appAgent, mayUse, opensIn, staysInWindow, stripOf } from './rules.js'

const HUB = 'https://hub.example.com'

describe('opensIn', () => {
  it('gives the hub’s own pages a window of the app and other sites the browser', () => {
    expect(opensIn(`${HUB}/p/abc`, HUB, HUB)).toBe('window')
    expect(opensIn('https://github.com/x', HUB, HUB)).toBe('browser')
    expect(opensIn('mailto:john@example.com', HUB, HUB)).toBe('browser')
    expect(opensIn('https://hub.example.com.evil.example.net/', HUB, HUB)).toBe('browser')
  })

  it('keeps the empty window the page fills itself (a tracker’s sign-in), only for the hub’s page', () => {
    expect(opensIn('about:blank', HUB, HUB)).toBe('popup')
    expect(opensIn('about:blank', 'https://evil.example.net', HUB)).toBe('nowhere')
  })

  it('hands no other scheme to the system', () => {
    for (const url of ['file:///C:/Windows/system32/calc.exe', 'ms-settings:', 'javascript:alert(1)', 'not an address']) expect(opensIn(url, HUB, HUB)).toBe('nowhere')
  })
})

describe('staysInWindow', () => {
  it('lets the hub’s page move only over the hub, and a sign-in in front of it go where it needs', () => {
    expect(staysInWindow(`${HUB}/stats`, `${HUB}/`, HUB)).toBe(true)
    expect(staysInWindow('https://github.com/', `${HUB}/`, HUB)).toBe(false)
    expect(staysInWindow('https://id.example.net/next', 'https://login.example.net/', HUB)).toBe(true)
    expect(staysInWindow('file:///C:/x', 'https://login.example.net/', HUB)).toBe(false)
  })
})

describe('mayUse', () => {
  it('gives the hub’s page what a browser asks a person for, and nothing to others', () => {
    for (const permission of ['notifications', 'media', 'clipboard-read', 'clipboard-sanitized-write', 'fullscreen']) {
      expect(mayUse(permission, `${HUB}/`, HUB)).toBe(true)
      expect(mayUse(permission, 'https://github.com/', HUB)).toBe(false)
      expect(mayUse(permission, '', HUB)).toBe(false)
      expect(mayUse(permission, `${HUB}/`, null)).toBe(false)
    }
    expect(mayUse('geolocation', HUB, HUB)).toBe(false)
  })
})

describe('appAgent', () => {
  const electrons = 'Mozilla/5.0 (Windows NT 10.0) AppleWebKit/537.36 (KHTML, like Gecko) EvenKeel/0.2.0 Chrome/150.0.0.0 Electron/45.8.2 Safari/537.36'

  it('names the app once, under its own name and not Electron’s', () => {
    expect(appAgent(electrons, 'Even Keel', '0.2.0')).toBe('Mozilla/5.0 (Windows NT 10.0) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/150.0.0.0 Safari/537.36 EvenKeel/0.2.0')
  })
})

describe('stripOf', () => {
  it('draws the buttons light on a dark page and dark on a light one', () => {
    expect(stripOf('#141413')).toMatchObject({ color: '#141413', dark: true })
    expect(stripOf('#f4f3ef')).toMatchObject({ color: '#f4f3ef', dark: false })
    expect(stripOf('red')).toBeNull()
    expect(stripOf(null)).toBeNull()
  })
})

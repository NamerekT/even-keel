import { describe, expect, it } from 'vitest'
import { choiceOf, fits, machineSystems, placeOf, sameChoice, systemNamed } from './choice.js'

const systems = machineSystems({ pc: { platform: 'win32' }, srv: { platform: 'linux' }, mac: { platform: 'darwin' }, odd: { platform: 'freebsd' }, silent: {} })

describe('a choice of machines (BTN-2512)', () => {
  it('knows the systems the hub was told of', () => {
    expect(systems).toEqual({ pc: 'windows', srv: 'linux', mac: 'macos' })
  })

  it('takes a machine by its system, by its id, or by either', () => {
    expect(fits(['os:windows'], 'pc', systems)).toBe(true)
    expect(fits(['os:windows'], 'srv', systems)).toBe(false)
    expect(fits(['os:windows', 'srv'], 'srv', systems)).toBe(true)
    expect(fits(['os:windows', 'srv'], 'mac', systems)).toBe(false)
    expect(fits([], 'mac', systems)).toBe(true)
  })

  it('takes a machine of an unknown system by its id alone', () => {
    expect(fits(['os:linux'], 'silent', systems)).toBe(false)
    expect(fits(['silent'], 'silent', systems)).toBe(true)
  })

  it('goes by the task, then its component, then any machine', () => {
    const task = { component: 'Desktop app', componentMachines: ['os:windows'] }
    expect(placeOf({ machines: ['srv'] }, task)).toEqual({ choice: ['srv'], from: null, own: true })
    expect(placeOf({ machines: [] }, task)).toEqual({ choice: [], from: null, own: true })
    expect(placeOf({}, task)).toEqual({ choice: ['os:windows'], from: 'Desktop app', own: false })
    expect(placeOf(undefined, task)).toEqual({ choice: ['os:windows'], from: 'Desktop app', own: false })
    expect(placeOf(undefined, { component: 'Server' })).toEqual({ choice: [], from: null, own: false })
    expect(placeOf(undefined, undefined)).toEqual({ choice: [], from: null, own: false })
  })

  it('reads the entries sent, each once, and refuses what it cannot read', () => {
    expect(choiceOf([' pc ', 'os:windows', 'pc', ''])).toEqual(['pc', 'os:windows'])
    expect(choiceOf([])).toEqual([])
    expect(choiceOf('pc')).toBeNull()
    expect(choiceOf([7])).toBeNull()
    expect(choiceOf(['os:beos'])).toBeNull()
  })

  it('knows a system by the name people write', () => {
    expect([' Windows', 'LINUX', 'macOS', 'Mac', 'Solaris'].map(systemNamed)).toEqual(['windows', 'linux', 'macos', 'macos', undefined])
  })

  it('compares choices whatever their order', () => {
    expect(sameChoice(['pc', 'os:linux'], ['os:linux', 'pc'])).toBe(true)
    expect(sameChoice([], ['pc'])).toBe(false)
  })
})

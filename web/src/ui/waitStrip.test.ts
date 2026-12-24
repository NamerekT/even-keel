import { afterEach, describe, expect, it } from 'vitest'
import { setLanguage } from '../i18n/index.js'
import { waitForms } from './waitStrip.js'

const NOW = new Date(2026, 11, 23, 19, 0)
const at = (day: number, hours: number, minutes: number) => new Date(2026, 11, day, hours, minutes).toISOString()

afterEach(() => setLanguage('en'))

describe('waitForms (BTN-2251)', () => {
  it('says until when a limit holds the chain, ever shorter for a narrow phone', () => {
    expect(waitForms({ kind: 'limit', until: at(23, 20, 34) }, NOW)).toEqual(['limit until 20:34', 'until 20:34', 'u. 20:34', '20:34'])
  })

  it('names the model whose week ran out', () => {
    expect(waitForms({ kind: 'model', model: 'Fable', until: at(23, 20, 34) }, NOW)).toEqual(['Fable until 20:34', 'until 20:34', 'u. 20:34', '20:34'])
  })

  it('says a limits poll as a check, not as the end of the wait', () => {
    expect(waitForms({ kind: 'limits', wait: { account: 'global', next: at(23, 19, 4) } }, NOW)).toEqual(['limits check 19:04', 'check 19:04', 'c. 19:04'])
  })

  it('names the day of a moment a day away and further', () => {
    expect(waitForms({ kind: 'limit', until: at(24, 9, 0) }, NOW)[1]).toBe('until 09:00')
    expect(waitForms({ kind: 'limit', until: at(26, 9, 0) }, NOW)).toEqual(['limit until Sat 09:00', 'until Sat 09:00', 'u. Sat 09:00', 'Sat 09:00'])
  })

  it('gives the date alone from a week on, where a weekday would mislead', () => {
    expect(waitForms({ kind: 'limit', until: at(30, 9, 0) }, NOW)).toEqual(['limit until Dec 30', 'until Dec 30', 'u. Dec 30', 'Dec 30'])
  })

  it('stays "waiting" where no time is known, or it has passed', () => {
    const waiting = ['waiting']
    expect(waitForms({ kind: 'closing', task: 'ABC-1' }, NOW)).toEqual(waiting)
    expect(waitForms({ kind: 'model', model: 'Fable', until: null }, NOW)).toEqual(waiting)
    expect(waitForms({ kind: 'limits', wait: { account: 'global', next: null } }, NOW)).toEqual(waiting)
    expect(waitForms({ kind: 'limit', until: at(23, 18, 59) }, NOW)).toEqual(waiting)
  })

  it('names what the person has to end, "waiting" on a narrow phone (BTN-2252)', () => {
    const notice = { code: 'folder.busy', params: {} } as never
    expect(waitForms({ kind: 'slot', notice }, NOW)).toEqual(['no free slot', 'waiting'])
    expect(waitForms({ kind: 'folder', notice }, NOW)).toEqual(['folder is busy', 'waiting'])
    expect(waitForms({ kind: 'remote', task: 'ABC-1' }, NOW)).toEqual(['not pushed', 'waiting'])
    expect(waitForms({ kind: 'packages', packages: [], passing: false }, NOW)).toEqual(['packages fail', 'waiting'])
    expect(waitForms({ kind: 'packages', packages: [], passing: true }, NOW)).toEqual(['waiting'])
  })

  it('speaks Russian', () => {
    setLanguage('ru')
    expect(waitForms({ kind: 'limit', until: at(26, 9, 0) }, NOW)).toEqual(['лимит до сб 09:00', 'до сб 09:00', 'д. сб 09:00', 'сб 09:00'])
    expect(waitForms({ kind: 'limits', wait: { account: 'global', next: at(23, 19, 4) } }, NOW)).toEqual(['опрос лимитов 19:04', 'опрос 19:04', 'о. 19:04'])
  })
})

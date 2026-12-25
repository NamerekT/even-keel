import type { Location, NavigateFunction } from 'react-router'
import { describe, expect, it, vi } from 'vitest'
import { DEFAULT_REPORTS, type ReportTask } from '../../../src/reports/model.js'
import { reportAddress } from './reportAddress.js'
import { codeOf, dayCovers, withSchedule } from './reportLook.js'

const day = { on: true, at: '08:00', from: '08:00', to: '08:00' }

describe('withSchedule', () => {
  it('brings the end along with a new start, even an end changed before, and leaves the start alone with a new end', () => {
    const own = { ...DEFAULT_REPORTS, day: { ...day, to: '07:00' } }
    expect(withSchedule(own, { day: { from: '22:00' } }, 'UTC').day).toMatchObject({ from: '22:00', to: '22:00' })
    expect(withSchedule(own, { day: { to: '23:00' } }, 'UTC').day).toMatchObject({ from: '08:00', to: '23:00' })
  })

  it('writes the browser’s zone with a time', () => {
    expect(withSchedule({ ...DEFAULT_REPORTS, zone: 'UTC' }, { week: { at: '09:00' } }, 'Europe/Berlin')).toMatchObject({ zone: 'Europe/Berlin', week: { at: '09:00', day: 1 } })
  })
})

describe('dayCovers', () => {
  it('is the last 24 hours when all three times are one', () => expect(dayCovers(day)).toBeNull())

  it.each([
    ['a night', { ...day, from: '22:00' }, [1, 0]],
    ['a calendar day', { ...day, from: '00:00', to: '00:00' }, [1, 0]],
    ['a working day over after it comes', { ...day, from: '09:00', to: '18:00' }, [1, 1]],
    ['a day over after it comes', { ...day, from: '20:00', to: '20:00' }, [2, 1]],
  ])('%s', (_, of, days) => {
    const covers = dayCovers(of)!
    expect([covers.from[0], covers.to[0]]).toEqual(days)
  })
})

const task = (key: string, lines: ReportTask['lines']): ReportTask => ({ task: key, title: key, closedAt: '2026-12-24T07:00:00.000Z', workedMs: null, lines })
const lines = (added: number, testAdded = 0) => ({ added, removed: 1, testAdded, testRemoved: 0 })

describe('codeOf', () => {
  it('sums what is known and says of how many tasks', () => {
    expect(codeOf([task('A-1', lines(10, 4)), task('A-2', null), task('A-3', lines(30)), task('A-4', lines(20)), task('A-5', lines(5))])).toMatchObject({
      added: 65,
      removed: 4,
      tests: 4,
      counted: 4,
      largest: [{ task: 'A-3' }, { task: 'A-4' }, { task: 'A-1' }],
    })
  })

  it('names no largest change of a single task, and is nothing when no task is counted', () => {
    expect(codeOf([task('A-1', lines(10))])!.largest).toEqual([])
    expect(codeOf([task('A-1', null)])).toBeNull()
  })
})

describe('reportAddress', () => {
  const at = (search: string, state: unknown = null) => {
    const navigate = vi.fn()
    return { navigate, address: reportAddress({ search, hash: '#ABC-1', state } as Location, navigate as unknown as NavigateFunction) }
  }

  it('reads the reports, one a project, the archive and the settings', () => {
    expect(at('?report=a.1%2Cb.2&reports=a&report-settings=b').address).toMatchObject({ reports: ['a.1', 'b.2'], archive: 'a', settings: 'b' })
    expect(at('').address).toMatchObject({ reports: [], archive: null, settings: null })
  })

  it('opens each window as a step of the history, the rest of the address kept', () => {
    const { navigate, address } = at('?view=parents&reports=a')
    address.open('a.1')
    expect(navigate).toHaveBeenCalledExactlyOnceWith({ search: 'view=parents&reports=a&report=a.1', hash: '#ABC-1' }, { state: { report: true }, replace: false })
  })

  it('goes back from a window a step opened', () => {
    const { navigate, address } = at('?report=a.1&reports=a', { report: true })
    address.close()
    expect(navigate).toHaveBeenCalledExactlyOnceWith(-1)
  })

  it.each([
    ['?report=a.1&reports=a&report-settings=a', 'report=a.1&reports=a'],
    ['?report=a.1&reports=a', 'reports=a'],
    ['?reports=a', ''],
  ])('closes only the top window of an address opened from outside: %s', (search, left) => {
    const { navigate, address } = at(search)
    address.close()
    expect(navigate).toHaveBeenCalledExactlyOnceWith({ search: left, hash: '#ABC-1' }, { state: null, replace: true })
  })

  it('shows all the reports in place of the open one, and goes back to the archive it was opened from', () => {
    const fresh = at('?report=a.1', { report: true })
    fresh.address.showAll('a')
    expect(fresh.navigate).toHaveBeenCalledExactlyOnceWith({ search: 'reports=a', hash: '#ABC-1' }, { state: { report: true }, replace: true })
    const under = at('?reports=a&report=a.1', { report: true })
    under.address.showAll('a')
    expect(under.navigate).toHaveBeenCalledExactlyOnceWith(-1)
  })
})

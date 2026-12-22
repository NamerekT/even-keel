import { describe, expect, it } from 'vitest'
import { readerSettings } from '../../../src/stats/model.js'
import { t } from '../i18n/index.js'
import { missingFields } from './connectionFields.js'

describe('the fields a stats answer misses', () => {
  it('names them as the settings page labels them', () => {
    expect(missingFields('TALLY_DB_NAME, TALLY_READER_PASSWORD')).toBe(`${t.tally.database}, ${t.tally.readerPassword}`)
  })

  it('knows every variable the reader can miss', () => {
    expect(missingFields(String(readerSettings({})))).not.toMatch(/TALLY_/)
  })

  it('leaves a reason that is no variable as it came', () => {
    expect(missingFields('not ready')).toBe('not ready')
  })
})

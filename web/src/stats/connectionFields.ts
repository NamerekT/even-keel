import { t } from '../i18n/index.js'

export const FIELDS = ['host', 'port', 'name', 'readerPassword', 'writerPassword'] as const
export type Field = (typeof FIELDS)[number]

export const VARIABLES: Record<Field, string> = {
  host: 'TALLY_DB_HOST',
  port: 'TALLY_DB_PORT',
  name: 'TALLY_DB_NAME',
  readerPassword: 'TALLY_READER_PASSWORD',
  writerPassword: 'TALLY_WRITER_PASSWORD',
}

export const LABELS: Record<Field, () => string> = {
  host: () => t.tally.host,
  port: () => t.tally.port,
  name: () => t.tally.database,
  readerPassword: () => t.tally.readerPassword,
  writerPassword: () => t.tally.writerPassword,
}

/** The variables an `off` answer names, as the labels of the connection form in Settings → Stats. */
export function missingFields(reason: string): string {
  return reason
    .split(', ')
    .map((name) => {
      const field = FIELDS.find((each) => VARIABLES[each] === name)
      return field === undefined ? name : LABELS[field]()
    })
    .join(', ')
}

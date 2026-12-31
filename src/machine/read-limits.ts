import type { TranscriptReads } from './services.js'

/** How long a read of a transcript waits for the machine: an answer of 8 MB, the link's limit, gets through at 1.1 Mbit/s. */
export const READ_MS = 60_000

/**
 * The same for a file or one part of a large one: up to 8 MB each, several downloads sharing the machine's uplink, and
 * a machine gone for a minute brings its answer once it is back.
 */
export const FILE_READ_MS = 120_000

const TRANSCRIPT_MS: Record<keyof TranscriptReads, number> = {
  record: READ_MS,
  feed: READ_MS,
  call: READ_MS,
  note: READ_MS,
  context: READ_MS,
  logbook: FILE_READ_MS,
  image: FILE_READ_MS,
  inboxFile: FILE_READ_MS,
  sharedFile: FILE_READ_MS,
  filePart: FILE_READ_MS,
}

/**
 * The deadline of a command, by its type (EKR-237): only the reads of `TranscriptReads`, of a tab's downloads and of a
 * browser's sites have one, since an answer the hub stopped waiting for changes nothing there. `undefined` — it waits as
 * long as it takes.
 */
export function readLimit(type: string): number | undefined {
  if (type === 'browser.download') return FILE_READ_MS
  if (type === 'browser.sites') return READ_MS
  const [group, name] = type.split('.')
  return group === 'transcript' && Object.hasOwn(TRANSCRIPT_MS, name!) ? TRANSCRIPT_MS[name as keyof TranscriptReads] : undefined
}

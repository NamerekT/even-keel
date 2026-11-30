import type { TranscriptImage } from '../sessions/entry.js'
import { transcriptFolds } from '../sessions/fold-cache.js'
import { firstOfLines } from '../sessions/lines.js'
import type { TranscriptSummary } from '../sessions/transcript.js'
import { RolloutFold, rolloutImagesOf } from './rollout.js'
import { rolloutFile } from './rolloutFiles.js'

/** The feed a session's record keeps. */
export const HISTORY_FEED = 5_000

/** The folds a rollout is read with: the record's, the logbook's feed, the feed with the calls' outputs. */
const KINDS = {
  record: () => new RolloutFold(HISTORY_FEED),
  feed: () => new RolloutFold(Infinity, true),
  'feed+results': () => new RolloutFold(Infinity, true, true),
} satisfies Record<string, () => RolloutFold>

export type RolloutKind = keyof typeof KINDS

/** Picture reads in progress, by file, call and place: the page asks again before a read of a big rollout ends. */
const imageReads = new Map<string, Promise<TranscriptImage | undefined>>()

/**
 * A rollout folded by the fold of `kind`, kept between reads in `transcriptFolds` (BTN-1927): a read folds only the
 * lines written since the last one, and readers at the same time wait for one read. `undefined` — no such session.
 */
export async function foldRollout(home: string, sessionId: string, kind: RolloutKind): Promise<TranscriptSummary | undefined> {
  const file = await rolloutFile(home, sessionId)
  return file === undefined ? undefined : transcriptFolds.summary(file, `codex:${kind}`, KINDS[kind])
}

/** Picture `index` of call `tool`, kept in the rollout even when its original file is gone; read line by line. */
export async function readRolloutImage(home: string, sessionId: string, tool: string, index: number): Promise<TranscriptImage | undefined> {
  const file = await rolloutFile(home, sessionId)
  if (file === undefined) return undefined
  const key = `${file}\0${tool}\0${index}`
  const known = imageReads.get(key)
  if (known !== undefined) return known
  const mark = JSON.stringify(tool)
  const read = firstOfLines(file, (line) => (line.includes(mark) ? rolloutImagesOf(line, tool) : undefined))
    .then((images) => images?.[index])
    .finally(() => imageReads.delete(key))
  imageReads.set(key, read)
  return read
}

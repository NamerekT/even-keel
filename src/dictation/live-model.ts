import type { Notice } from '../notice/notice.js'

/**
 * What the service tells the page of a live dictation (BTN-1532), a line of JSON each. No `node:*` here: the page reads
 * it too.
 */
export type LiveEvent =
  /** The name its sound comes under (`dictation/audio`). */
  | { type: 'start'; id: string }
  /** The open phrase, whole each time: it replaces the one before. */
  | { type: 'interim'; text: string }
  /** The open phrase is ready; the next one begins. */
  | { type: 'final'; text: string }
  /** Every live model refused: the words come after the stop, from the server of recordings. */
  | { type: 'recorded'; notice: Notice }
  /** The service heard enough by itself: the microphone may go off, the last words are on the way. */
  | { type: 'stopped' }
  /** The last line; `notice` — why it ended by itself. */
  | { type: 'end'; notice?: Notice }

/** The sound of the page: 16 bit PCM, mono. */
export const LIVE_RATE = 16_000
/** The bytes of 100 ms of it, one chunk of the page's. */
export const LIVE_CHUNK_BYTES = (LIVE_RATE / 10) * 2
/** Chunks in one post at the most: ten seconds of what gathered while the network stood. */
export const LIVE_POST_CHUNKS = 100

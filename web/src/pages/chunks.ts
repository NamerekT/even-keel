import { chunkOf } from '../ui/chunk.js'

/** The windows opened most, each a chunk that `main.tsx` fetches ahead and `LazyWindow` opens. */
export const taskCardChunk = chunkOf(async () => (await import('./TaskCard.js')).TaskCard)
export const transcriptWindowChunk = chunkOf(async () => (await import('./TranscriptWindow.js')).TranscriptWindow)

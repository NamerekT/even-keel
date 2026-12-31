import { noticeOf, type Notice } from '../../../src/notice/notice.js'
import type { OpenCodeMovePlace } from '../../../src/opencode/move-places.js'

/** The hub's own place has no machine. */
export const placeKey = (place: Pick<OpenCodeMovePlace, 'machine'>): string => place.machine ?? ''

export const moveOffered = (places: readonly OpenCodeMovePlace[]): boolean => places.some((place) => place.state !== 'done')

export const movable = (place: OpenCodeMovePlace): boolean =>
  place.online && place.blocker === undefined && (place.state === 'ready' || place.state === 'failed')

/** Each place is asked by a command of its own, so a refusal of one leaves the others going. By `placeKey`, the refused ones. */
export async function moveEach(
  places: readonly OpenCodeMovePlace[],
  command: (name: string, body?: Record<string, unknown>) => Promise<unknown>,
): Promise<Record<string, Notice>> {
  const refused: Record<string, Notice> = {}
  await Promise.all(places.map(async (place) => {
    try {
      await (place.machine === undefined ? command('account/moveOpenCode', undefined) : command('machines/moveOpenCode', { machine: place.machine }))
    } catch (error) {
      refused[placeKey(place)] = noticeOf(error)
    }
  }))
  return refused
}

import type { ServerResponse } from 'node:http'

/** The id the page gives a click on a file, as `?download=<id>` of its link. */
const ID = /^[\w-]{1,64}$/

/** The downloads under way by the page's click ids: a browser never tells the page when a native download ends (EKR-237). */
const running = new Map<string, number>()

/** Counts the answer as the download of `id` until its connection closes: whole, cancelled or failed. */
export function countDownload(id: string | null, response: ServerResponse): void {
  if (id === null || !ID.test(id) || response.destroyed) return
  running.set(id, (running.get(id) ?? 0) + 1)
  response.once('close', () => {
    const left = running.get(id)! - 1
    if (left === 0) running.delete(id)
    else running.set(id, left)
  })
}

export const downloadRunning = (id: string): boolean => running.has(id)

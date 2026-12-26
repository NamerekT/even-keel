import { useEffect, useState } from 'react'
import type { LeakFile, LeakFileQuery, LeakGrowth } from '../../../src/leaks/file-model.js'
import { noticeOf, type Notice } from '../../../src/notice/notice.js'
import { useLive } from '../live/context.js'
import type { ItemFile } from './items.js'

export type Reading<T> = { is: 'reading' } | { is: 'read'; data: T } | { is: 'error'; error: Notice }

const READING: Reading<never> = { is: 'reading' }

export interface FileReads {
  file: Reading<LeakFile>
  growth: Reading<LeakGrowth>
  /** Reads the lines around `line`; what is shown stays until they come. */
  goTo: (line: number) => void
  /** Reads again what failed. */
  again: () => void
}

/**
 * The file of a row and how it grew (BTN-2523), read when the row is opened and never before. `item` stays the same
 * while the row is mounted; none — nothing is read.
 */
export function useLeakFile(project: string, item: ItemFile | undefined): FileReads {
  const live = useLive()
  const [line, setLine] = useState(1)
  const [tries, setTries] = useState({ file: 0, growth: 0 })
  const [file, setFile] = useState<Reading<LeakFile>>(READING)
  const [growth, setGrowth] = useState<Reading<LeakGrowth>>(READING)
  const query: LeakFileQuery | null = item === undefined ? null : { project, machine: item.machine, ask: item.ask }

  useEffect(() => follow(query, (asked) => live.leakFile(asked, line), setFile), [line, tries.file])
  useEffect(() => follow(query, (asked) => live.leakGrowth(asked), setGrowth), [tries.growth])

  const again = () => {
    if (file.is === 'error') setFile(READING)
    if (growth.is === 'error') setGrowth(READING)
    setTries({ file: tries.file + (file.is === 'error' ? 1 : 0), growth: tries.growth + (growth.is === 'error' ? 1 : 0) })
  }
  return { file, growth, goTo: setLine, again }
}

function follow<T>(query: LeakFileQuery | null, load: (query: LeakFileQuery) => Promise<T>, set: (read: Reading<T>) => void): (() => void) | undefined {
  if (query === null) return undefined
  let alive = true
  load(query).then(
    (data) => alive && set({ is: 'read', data }),
    (reason: unknown) => alive && set({ is: 'error', error: noticeOf(reason) }),
  )
  return () => {
    alive = false
  }
}

import { useEffect, useMemo, useRef } from 'react'
import { useLive } from '../live/context.js'
import { lostRun } from '../lostRun.js'
import { RunSaver } from './runSaver.js'

/**
 * What saves the picks of a task's "Launch" (BTN-2511), one for a task: turning to another task, closing the card or
 * leaving the page sends what waits.
 */
export function useRunSaver(project: string, task: string, onChanged: () => void): RunSaver {
  const { state, command } = useLive()
  const latest = useRef({ state, command, onChanged })
  latest.current = { state, command, onChanged }
  const saver = useMemo(
    () =>
      new RunSaver({
        saved: () => latest.current.state?.runs?.[project]?.[task],
        // The page may be closing under any write, not only the one its closing sends.
        write: (run) => latest.current.command('task/run', { task, ...run }, { keepalive: true }),
        landed: () => latest.current.onChanged(),
        lost: (notice) => lostRun.set({ project, task, notice }),
      }),
    [project, task],
  )
  useEffect(() => {
    saver.enter()
    const hidden = () => document.visibilityState === 'hidden' && saver.hide()
    const gone = () => saver.hide()
    document.addEventListener('visibilitychange', hidden)
    window.addEventListener('pagehide', gone)
    return () => {
      document.removeEventListener('visibilitychange', hidden)
      window.removeEventListener('pagehide', gone)
      saver.leave()
    }
  }, [saver])
  return saver
}

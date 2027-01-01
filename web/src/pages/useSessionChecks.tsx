/** The checks the session ran (BTN-1304): their runs and blocks, the tab of the task panel and a phone's screen of them. */
import { useMemo, useState } from 'react'
import type { RunningCommand } from '../../../src/sessions/feed.js'
import type { FeedLine, Turn } from '../../../src/sessions/transcript.js'
import { CheckChip, CheckSheetRow } from './ChatChecks.js'
import { usePanelTab } from './ChatTaskPanel.js'
import { checkBlocks, checkRuns, useFeedChecks, type CheckRun } from './checkRuns.js'

interface Session {
  /** The window writes to its session, so its checks are shown. */
  canCheck: boolean
  project: string | undefined
  lines: FeedLine[] | null | undefined
  live: boolean
  /** A turn of the session goes on. */
  working: boolean
  call: Turn['tool'] | null
  commands: RunningCommand[] | undefined
}

export function useSessionChecks({ canCheck, project, lines, live, working, call, commands }: Session) {
  const feedChecks = useFeedChecks(canCheck ? project : undefined, lines)
  const runs = useMemo(
    () => (lines == null ? [] : checkRuns(lines, feedChecks, { live, turning: working, call, commands })),
    [lines, feedChecks, live, working, call, commands],
  )
  const blocks = useMemo(() => checkBlocks(runs), [runs])
  const failed = blocks.some((block) => block.last.outcome === 'failed')
  const [tab, chooseTab] = usePanelTab()
  const [screen, setScreen] = useState(false)
  const last: CheckRun | undefined = canCheck ? runs.at(-1) : undefined
  return { feedChecks, blocks, failed, tab, chooseTab, screen, setScreen, last }
}

/** The last check as a chip under the field, and on a phone as a row of the ring's sheet; a press opens the checks. */
export function lastCheck(last: CheckRun | undefined, open: () => void) {
  const chip = last === undefined ? undefined : <CheckChip run={last} onOpen={open} />
  // A press closes the sheet and opens the checks' screen.
  const sheet =
    last === undefined
      ? undefined
      : (close: () => void) => (
          <CheckSheetRow
            run={last}
            onOpen={() => {
              close()
              open()
            }}
          />
        )
  return { chip, sheet }
}

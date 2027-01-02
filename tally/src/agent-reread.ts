import type { FileState, Store } from './load.js'

// The tool calls of Codex, OpenCode and Copilot (BTN-2671) are parsed with everything else on new reads; files read
// before that are read once more, whole. Bump to read every file of these agents again after their parsing changes.
export const AGENT_CALLS_VERSION = '1'
export const AGENT_CALLS_MARK = 'agent_calls_backfill'

export interface RereadMark {
  /** The version the re-read last finished at, null before any. */
  done(): Promise<string | null>
  finish(version: string): Promise<void>
}

export interface AgentReread {
  /** The store the files of these agents are loaded through. */
  store: Store
  /** What a load is told of a file's earlier read: nothing until the re-read is done. */
  stored(file: FileState | undefined): FileState | undefined
  /** Call after every load of the pass: the mark is set only when no write failed. */
  finish(): Promise<void>
}

export async function agentReread(store: Store, mark: RereadMark): Promise<AgentReread> {
  const done = (await mark.done()) === AGENT_CALLS_VERSION
  let failed = false
  return {
    store: {
      files: () => store.files(),
      write: async (batch, file) => {
        try {
          await store.write(batch, file)
        } catch (error) {
          failed = true
          throw error
        }
      },
    },
    stored: (file) => (done ? file : undefined),
    finish: async () => {
      if (!done && !failed) await mark.finish(AGENT_CALLS_VERSION)
    },
  }
}

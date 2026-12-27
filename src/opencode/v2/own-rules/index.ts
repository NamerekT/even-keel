import { pathKey } from '../../../paths.js'
import { markLoaded } from '../loaded.js'

interface Part {
  text: string
  metadata?: { experimental?: { instructions?: readonly { key: string; text: string }[] } }
}
interface Context {
  options: { above: string[]; loaded?: unknown }
  session: { hook(name: 'context' | 'compaction' | 'generate', run: (event: { system: Part[] }) => void): Promise<unknown> }
}

/** The `core/instructions` source is `Instructions from: <path>\n<content>` for each file, a blank line between them. */
const BETWEEN_FILES = /\n\n(?=Instructions from: )/
const HEADER = /^Instructions from: (.*)/

/**
 * Cuts the rules files of the folders above the worktree (`above`, `../../rules-v2.ts`) out of the system prompt.
 * OpenCode 2 has no switch for them, but shows a hook the text each source put into the prompt.
 */
export default {
  id: 'even-keel.own-rules',
  async setup(ctx: Context): Promise<void> {
    const above = new Set(ctx.options.above.map((file) => pathKey(file)))
    const isAbove = (block: string) => {
      const file = HEADER.exec(block)?.[1]
      return file !== undefined && above.has(pathKey(file))
    }
    const cut = (event: { system: Part[] }) => {
      for (const part of event.system) {
        const rules = part.metadata?.experimental?.instructions?.find((source) => source.key === 'core/instructions')?.text
        if (rules === undefined) continue
        const own = rules.split(BETWEEN_FILES).filter((block) => !isAbove(block)).join('\n\n')
        part.text = part.text.replace(rules, () => own)
      }
    }
    for (const name of ['context', 'compaction', 'generate'] as const) await ctx.session.hook(name, cut)
    await markLoaded(ctx.options)
  },
}

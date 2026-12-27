import type { AccountEntry } from '../../../src/account/model.js'
import { COPILOT } from '../../../src/copilot/name.js'

/** Copilot's account holds a GitHub token, a Claude subscription may run on a long token (BTN-1005), the others hold an API key. */
export function keyWord(entry: AccountEntry): 'key' | 'token' | 'longToken' {
  if (entry.longToken !== undefined) return 'longToken'
  return entry.agent === COPILOT ? 'token' : 'key'
}

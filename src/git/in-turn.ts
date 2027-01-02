import { AsyncLocalStorage } from 'node:async_hooks'
import { pathKey } from '../paths.js'
import type { Git } from './types.js'

interface Turn {
  key: string
  /** Over once its run ends: what that run left to happen later does not pass for it. */
  open: boolean
}

const holding = new AsyncLocalStorage<Turn>()
/** By checkout: the last run that took its turn or waits for it. */
const checkouts = new Map<string, Promise<unknown>>()

/**
 * What merges in a checkout runs one after another (EKR-277): the carry of a release branch, a landing and a sync of
 * main. Two at once meet each other's unmerged files. A run takes the turn of its own checkout again at once, as the
 * carry does for the sync of what it merged, so nothing gets between the two.
 */
export function inCheckoutTurn<T>(repo: string, run: () => Promise<T>): Promise<T> {
  const key = pathKey(repo)
  const held = holding.getStore()
  if (held?.key === key && held.open) return run()
  const turn: Turn = { key, open: true }
  const done: Promise<T> = (checkouts.get(key) ?? Promise.resolve())
    .catch(() => undefined)
    .then(async () => {
      try {
        return await holding.run(turn, run)
      } finally {
        turn.open = false
        if (checkouts.get(key) === done) checkouts.delete(key)
      }
    })
  checkouts.set(key, done)
  return done
}

/** Whether a run has the checkout's turn or waits for it. */
export function checkoutTaken(repo: string): boolean {
  return checkouts.has(pathKey(repo))
}

/** The subcommands that update a clone's refs from a remote or to it; a `git sync` alias is one too. */
const REF_WRITERS: ReadonlySet<string> = new Set(['fetch', 'pull', 'push', 'sync'])

/**
 * Git whose fetches, pulls, pushes and syncs of one folder run one after another (BTN-1720): two at once in a clone
 * race for its remote-tracking refs, and the one that loses fails with `incorrect old value provided`. A landing and a
 * forward to another machine's commit meet like that in the main checkout. Other calls and other folders run at once;
 * a call of a worktree is its own folder's, so a session's own git there is not waited for.
 */
export function remoteCallsInTurn(git: Git): Git {
  const tails = new Map<string, Promise<unknown>>()
  return (cwd, args, env) => {
    if (!REF_WRITERS.has(args[0] ?? '')) return git(cwd, args, env)
    const key = pathKey(cwd)
    const run = (tails.get(key) ?? Promise.resolve()).catch(() => undefined).then(() => git(cwd, args, env))
    tails.set(key, run)
    void run.catch(() => undefined).then(() => {
      if (tails.get(key) === run) tails.delete(key)
    })
    return run
  }
}

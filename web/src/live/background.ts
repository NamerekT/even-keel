import { isCoarsePointer } from '../layout/useCoarsePointer.js'

/*
 * A phone's page in the background spends no traffic (BTN-2109): it is on a metered network, and nobody sees the tab.
 * A computer's tab goes on as it is: its title counts the questions.
 */

function inView(): boolean {
  return document.visibilityState === 'visible'
}

/** Tells `link` each time a phone's page leaves the view and each time any page comes back; returns the unsubscribe. */
export function followView(link: { leave(): void; wake(): void }): () => void {
  const tell = () => {
    if (inView()) link.wake()
    else if (isCoarsePointer()) link.leave()
  }
  if (!inView()) tell()
  document.addEventListener('visibilitychange', tell)
  return () => document.removeEventListener('visibilitychange', tell)
}

/** `setTimeout` of a poll: due while a phone's page is in the background, it runs on the return. Returns the cancel. */
export function later(run: () => void, ms: number): () => void {
  const due = Date.now() + ms
  const stop = () => {
    clearTimeout(timer)
    document.removeEventListener('visibilitychange', back)
  }
  const fire = () => {
    stop()
    run()
  }
  const back = () => {
    if (inView() && Date.now() >= due) fire()
  }
  const timer = setTimeout(() => {
    if (inView() || !isCoarsePointer()) fire()
  }, ms)
  document.addEventListener('visibilitychange', back)
  return stop
}

/** `setInterval` of a poll, by the rule of `later`. */
export function every(run: () => void, ms: number): () => void {
  const turn = () => {
    stop = later(turn, ms)
    run()
  }
  let stop = later(turn, ms)
  return () => stop()
}

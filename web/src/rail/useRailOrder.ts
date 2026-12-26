import { useEffect, useRef, useState } from 'react'
import { mergeOrder, orderProjects } from '../../../src/projects/order.js'
import { noticeOf, type Notice } from '../../../src/notice/notice.js'
import { useActions } from '../live/context.js'
import { whilePressed } from '../live/press.js'

/** A command of the rail without `useCommand`, which would draw the rail on every state event. */
export function useRailCommand(): { send: (name: string, body: Record<string, unknown>) => Promise<boolean>; failure: Notice | null } {
  const { command } = useActions()
  const [failure, setFailure] = useState<Notice | null>(null)
  const send = (name: string, body: Record<string, unknown>) =>
    whilePressed(async () => {
      setFailure(null)
      try {
        await command(name, body)
        return true
      } catch (reason) {
        setFailure(noticeOf(reason))
        return false
      }
    })
  return { send, failure }
}

/**
 * The projects' order with the person's move in it at once: it holds until the state brings the same one, and a refusal
 * takes it back. `move` takes the new order of a part of the projects, the others keep their places.
 */
export function useRailOrder(served: readonly string[], send: (name: string, body: Record<string, unknown>) => Promise<boolean>): [order: readonly string[], move: (part: string[]) => void] {
  const [pending, setPending] = useState<string[] | null>(null)
  const out = useRef(0)
  const key = served.join(' ')
  useEffect(() => {
    // Of two moves in a row the first one's answer must not take the second back.
    setPending((mine) => (mine === null || out.current === 0 || orderProjects(mine, served).join(' ') === key ? null : mine))
  }, [key])

  const order = pending === null ? served : orderProjects(pending, served)
  const move = (part: string[]) => {
    setPending(mergeOrder(order, part))
    out.current += 1
    void send('chain/queue', { order: part }).then((taken) => {
      out.current -= 1
      if (!taken) setPending(null)
    })
  }
  return [order, move]
}

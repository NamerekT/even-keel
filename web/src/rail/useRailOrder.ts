import { useEffect, useRef, useState } from 'react'
import { idsOf, keptFolders, entriesOf, type Entry, type ProjectFolder } from '../../../src/projects/folders.js'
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

interface Arranged {
  order: readonly string[]
  folders: readonly ProjectFolder[]
}

const keyOf = ({ order, folders }: Arranged) => JSON.stringify([order, folders])

/**
 * The projects' order and folders with the person's move in them at once: it holds until the state brings the same, and a
 * refusal takes it back. `change` takes the new places of a part of the list, every folder among them; the projects
 * outside it keep their places.
 */
export function useRailOrder(
  served: readonly string[],
  folders: readonly ProjectFolder[],
  send: (name: string, body: Record<string, unknown>) => Promise<boolean>,
): [order: readonly string[], folders: ProjectFolder[], change: (entries: readonly Entry[]) => void] {
  const [pending, setPending] = useState<Arranged | null>(null)
  const out = useRef(0)
  const arrangedBy = ({ order, folders: mine }: Arranged): Arranged => {
    const next = orderProjects(order, served)
    return { order: next, folders: keptFolders(mine, next) }
  }
  const key = keyOf({ order: served, folders })
  useEffect(() => {
    // Of two moves in a row the first one's answer must not take the second back.
    setPending((mine) => (mine === null || out.current === 0 || keyOf(arrangedBy(mine)) === key ? null : mine))
  }, [key])

  const shown = arrangedBy(pending ?? { order: served, folders })
  const change = (entries: readonly Entry[]) => {
    const part = idsOf(entries)
    const made = entries.filter((entry): entry is ProjectFolder => typeof entry !== 'string')
    const order = idsOf(entriesOf(mergeOrder(shown.order, part), made))
    setPending({ order, folders: made })
    out.current += 1
    const same = JSON.stringify(keptFolders(made, order)) === JSON.stringify(shown.folders)
    void send('chain/queue', { order: part, ...(!same && { folders: made }) }).then((taken) => {
      out.current -= 1
      if (!taken) setPending(null)
    })
  }
  return [shown.order, [...shown.folders], change]
}

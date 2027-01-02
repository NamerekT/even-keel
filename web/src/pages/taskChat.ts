import { useLocation, useNavigate, type Location } from 'react-router'
import { isChatName } from '../../../src/chats/model.js'
import { VIEW_PARAM } from '../parents.js'
import { projectPath } from '../projectLookup.js'

/** The address parameter of a task's chat opened from a window (BTN-2792): `?talk=<key>` beside the window under it. */
const TALK_PARAM = 'talk'

/** What a step of the history holds: the chat was opened by it. */
interface TalkStep {
  talk?: boolean
}

export const talkedTask = (location: Location): string | null => new URLSearchParams(location.search).get(TALK_PARAM)

/** Whether the address names a chat, a task's or a project's: a card it does not have on top lies under that chat. */
export const chatNamed = (location: Location): boolean => talkedTask(location) !== null || isChatName(decodeURIComponent(location.hash.slice(1)))

/** Opens a task's chat over the window that asks for it: the rest of the address stays, as a new step of the history. */
export function useTalk(): (project: string, task: string) => void {
  const navigate = useNavigate()
  const { search } = useLocation()
  return (project, task) => {
    const next = new URLSearchParams(search)
    next.set(TALK_PARAM, task)
    // The chat is the task panel's, which only the chain's view has.
    next.delete(VIEW_PARAM)
    navigate({ pathname: projectPath(project), search: next.toString(), hash: task }, { state: { talk: true } })
  }
}

/** Closes that chat alone: the step back when it was opened by one, else its name leaves the address. */
export function useTalkEnd(): () => void {
  const navigate = useNavigate()
  const location = useLocation()
  return () => {
    if ((location.state as TalkStep | null)?.talk === true) return void navigate(-1)
    const next = new URLSearchParams(location.search)
    next.delete(TALK_PARAM)
    navigate({ search: next.toString(), hash: location.hash }, { replace: true })
  }
}

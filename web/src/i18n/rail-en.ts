import { plural } from './plural.js'
import type { railRu } from './rail-ru.js'

const nth = (place: number) => {
  const teen = place % 100 >= 11 && place % 100 <= 13
  return `${place}${teen ? 'th' : (['th', 'st', 'nd', 'rd'][place % 10] ?? 'th')}`
}

/** The list of projects at the left of every page (BTN-2528). */
export const railEn: typeof railRu = {
  label: 'Projects',
  question: 'Question',
  paused: 'Paused',
  error: 'Error',
  starting: 'Starting…',
  awaiting: 'Awaits tasks',
  queued: (place: number) => `In queue, ${nth(place)}`,
  ready: (count: number) => `${count} ${plural('en', count, { one: 'task', other: 'tasks' })} ready`,
  lastChat: (ago: string) => `Last chat ${ago}`,
  reading: 'Reading tasks…',
  none: 'No tasks',
  moreLanes: 'Also in work',
  openQuestion: 'Open the question',
  chatsWaiting: (count: number) => `${count} ${plural('en', count, { one: 'chat waits', other: 'chats wait' })} for you`,
  chatsUnread: (count: number) => `${count} unread ${plural('en', count, { one: 'chat', other: 'chats' })}`,
  quiet: 'Quiet',
  quietTip: 'Quiet: no chat and no launch for two weeks',
  tests: 'Test',
  testsTip: 'Test projects',
  waits: (count: number) => `${count} ${plural('en', count, { one: 'waits', other: 'wait' })} for you`,
  add: 'Add project',
  fold: 'Fold the list',
  unfold: 'Unfold the list',
  lock: 'Keep the list on screen',
  lockedTip: 'The list always stands here. Press to let it slide away while the pointer is elsewhere',
  looseTip: 'The list slides away while the pointer is elsewhere. Press to keep it here',
  lamp: { ready: 'ready to start', none: 'not started', queued: 'in the queue', awaiting: 'awaits tasks' },
  folderProjects: (count: number) => `${count} ${plural('en', count, { one: 'project', other: 'projects' })}`,
  folderBusy: (busy: number, count: number) => `${busy} in work, ${count} ${plural('en', count, { one: 'project', other: 'projects' })}`,
  folderName: 'Folder name',
  nameFolder: 'Name the folder',
  renameFolder: (name: string) => `Rename: ${name}`,
}

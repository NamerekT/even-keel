import type { searchRu } from './search-ru.js'

/** The search bar (BTN-2084). */
export const searchEn: typeof searchRu = {
  button: 'Search',
  placeholder: 'Tasks, chats, settings…',
  scopeSettings: 'Settings',
  scopeOff: 'Search everywhere, not only here',
  tabs: { all: 'All', task: 'Tasks', chat: 'Chats', setting: 'Settings', project: 'Projects' },
  groups: { task: 'Tasks', chat: 'Chats', setting: 'Settings', project: 'Projects', page: 'Pages', machine: 'Machines' },
  recent: 'Recent',
  idle: { active: 'Active chats', changed: 'Recently changed tasks', launched: 'Recently run projects' },
  clear: 'Clear',
  nothing: 'Nothing found',
  searching: 'Searching the tracker…',
  descriptions: 'Search descriptions',
  inDescription: 'in description',
  wide: 'Search everywhere',
  more: (count: number) => `${count} more`,
  hints: { pick: 'select', open: 'open', newTab: 'in a new tab', kind: 'kind', close: 'close' },
  session: 'Session',
  archived: 'archived',
  home: 'Start screen',
  shared: 'Shared',
}

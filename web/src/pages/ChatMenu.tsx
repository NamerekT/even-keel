import type { ChatCard } from '../../../src/chats/model.js'
import { folderAccount } from '../accountName.js'
import { t } from '../i18n/index.js'
import { useLive } from '../live/context.js'
import { ArchiveIcon, OpenOutIcon, RefreshIcon, TrashIcon } from '../ui/icons.js'
import { MoreMenu, type MoreItem } from '../ui/MoreMenu.js'
import { chatActions, type ChatAction } from './projectChats.js'

interface Props {
  chat: ChatCard
  className?: string
  /** The session's Remote Control link, offered first in the window's head (BTN-1956); `null` or absent — no line. */
  remote?: string | null
  onAct: (chat: ChatCard, action: ChatAction) => void
}

const ICONS: Record<ChatAction, () => React.JSX.Element> = { continue: RefreshIcon, archive: ArchiveIcon, delete: TrashIcon }

/**
 * The quiet ⋯ of a project chat (BTN-1775), one list for its card and its window's head. Archive and delete cannot be
 * undone, so their lines are red (`docs/design.md`, "Buttons"); going on in a new session (BTN-1776) opens a window
 * first and is not. A first session still launching cannot be archived yet. The window's list starts with Remote
 * Control while the session has it (BTN-1956), its tip naming the account the session shows in.
 */
export function ChatMenu({ chat, className, remote, onAct }: Props) {
  const { state } = useLive()
  const actions: MoreItem[] = chatActions(chat).map((action) => {
    const Icon = ICONS[action]
    return {
      label: t.chats.menu[action],
      icon: <Icon />,
      danger: action !== 'continue',
      ...(action === 'archive' && chat.state === 'starting' && chat.sessionId === null && { problem: t.chats.window.starting }),
      pick: () => onAct(chat, action),
    }
  })
  const items: MoreItem[] =
    remote == null
      ? actions
      : [{ label: t.chats.menu.remote, icon: <OpenOutIcon />, href: remote, tip: `${t.session.openRemote}${t.session.onlyIn(folderAccount(state, { account: chat.account, ...(chat.machine !== undefined && { machine: chat.machine }) }).name)}`, pick: () => {} }, ...actions]
  return <MoreMenu items={items} label={t.chats.menu.label} quiet className={className} />
}

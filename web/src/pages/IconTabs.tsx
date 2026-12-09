import type { KeyboardEvent, ReactNode } from 'react'
import { t } from '../i18n/index.js'
import { useTip } from '../ui/useTip.js'
import { UnsavedDot } from './settingsParts.js'
import '../ui/tip.css'

interface Tab<T extends string> {
  id: T
  title: string
  icon: ReactNode
}

/**
 * The tabs of a project's settings panel (BTN-2062): an icon each, the open one with its name too, so every tab fits a phone.
 * A closed tab's name is in its tip and its label. The arrows move the focus and Enter or Space opens the tab, so a
 * closed tab's tip can be read from the keyboard before it opens.
 */
export function IconTabs<T extends string>({
  tabs,
  open,
  dirty,
  onOpen,
  label = t.settings.groupsLabel,
}: {
  tabs: readonly Tab<T>[]
  open: T
  dirty: (id: T) => boolean
  onOpen: (id: T) => void
  label?: string
}) {
  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    const last = tabs.length - 1
    const at = tabs.findIndex(({ id }) => document.activeElement?.id === tabId(id))
    const to = { ArrowRight: at + 1, ArrowLeft: at - 1, Home: 0, End: last }[event.key]
    if (to === undefined || at < 0) return
    event.preventDefault()
    document.getElementById(tabId(tabs[(to + tabs.length) % tabs.length]!.id))?.focus()
  }
  return (
    <div className="settings-tabs settings-tabs--icons" role="tablist" aria-label={label} onKeyDown={onKeyDown}>
      {tabs.map((tab) =>
        tab.id === open ? (
          <button key={tab.id} id={tabId(tab.id)} type="button" role="tab" className="settings-tab" aria-selected tabIndex={0} onClick={() => onOpen(tab.id)}>
            {tab.icon}
            <span className="settings-tab__title">{tab.title}</span>
            {dirty(tab.id) && <UnsavedDot />}
          </button>
        ) : (
          <ClosedTab key={tab.id} tab={tab} dirty={dirty(tab.id)} onOpen={() => onOpen(tab.id)} />
        ),
      )}
    </div>
  )
}

export const tabId = (id: string) => `settings-tab-${id}`

function ClosedTab<T extends string>({ tab, dirty, onOpen }: { tab: Tab<T>; dirty: boolean; onOpen: () => void }) {
  const { shown, anchor, tip, show, point, hide, close } = useTip<HTMLButtonElement, HTMLSpanElement>(true, 'start')
  return (
    <button
      ref={anchor}
      id={tabId(tab.id)}
      type="button"
      role="tab"
      className="settings-tab settings-tab--icon"
      aria-selected={false}
      aria-label={dirty ? `${tab.title}, ${t.settings.unsaved}` : tab.title}
      tabIndex={-1}
      onClick={onOpen}
      onMouseEnter={point}
      onMouseLeave={hide}
      onFocus={show}
      onBlur={hide}
      onKeyDown={(event) => {
        if (event.key !== 'Escape' || !shown) return
        event.preventDefault()
        event.stopPropagation()
        close()
      }}
    >
      {tab.icon}
      {/* No `title` on the dot here: the tab's own tip says it, and two tips would open at once. */}
      {dirty && <span className="settings-dot settings-tab__dot" aria-hidden="true" />}
      {shown && (
        <span ref={tip} popover="manual" className="tip" role="tooltip" aria-hidden="true">
          <span>{tab.title}</span>
          {dirty && <span className="tip__muted">{t.settings.unsaved}</span>}
        </span>
      )}
    </button>
  )
}

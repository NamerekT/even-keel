import { useId, useRef, type ReactNode } from 'react'
import { t } from '../i18n/index.js'
import { useNarrow } from '../layout/useNarrow.js'
import { useBackdropClose } from '../ui/backdrop.js'
import { CloseIcon, MenuIcon } from '../ui/icons.js'
import { slideOut } from '../ui/sheetMotion.js'
import { UnsavedDot } from './settingsParts.js'
import './settingsNav.css'

interface NavGroup<T extends string> {
  id: T
  title: string
  icon: ReactNode
}

interface Props<T extends string> {
  /** The menu's sections, each a list of its groups; a section without a title has no caption (a project's tabs). */
  sections: readonly { id: string; title?: string; groups: readonly NavGroup<T>[] }[]
  open: T
  dirty: (id: T) => boolean
  onOpen: (id: T) => void
}

/** The groups of the settings page: a column at the left, and on a narrow screen a drawer behind a button. */
export function SettingsNav<T extends string>({ sections, open, dirty, onOpen }: Props<T>) {
  const narrow = useNarrow()
  const drawer = useRef<HTMLDialogElement>(null)
  const shut = () => {
    const panel = drawer.current
    if (panel === null || !panel.open || panel.dataset.leaving !== undefined) return
    slideOut(panel, 'translateX(-100%)', (run) => {
      panel.close()
      run?.cancel()
      delete panel.dataset.leaving
    })
  }
  const backdrop = useBackdropClose(drawer, shut, { exit: false })
  const prefix = useId()
  const groups = sections.flatMap((section) => section.groups)
  const current = groups.find((group) => group.id === open)!

  const list = sections.map((section) => {
    const head = section.title === undefined ? undefined : `${prefix}-${section.id}`
    return (
      <div key={section.id} className="settings-nav__section">
        {head !== undefined && (
          <div id={head} className="settings-nav__caption">
            {section.title}
          </div>
        )}
        <ul className="settings-nav__list" aria-labelledby={head}>
          {section.groups.map(({ id, title, icon }) => (
            <li key={id}>
              <button
                type="button"
                className="settings-nav__item"
                aria-current={id === open ? 'true' : undefined}
                onClick={() => {
                  onOpen(id)
                  shut()
                }}
              >
                {icon}
                <span className="settings-nav__title">{title}</span>
                {dirty(id) && <UnsavedDot />}
              </button>
            </li>
          ))}
        </ul>
      </div>
    )
  })

  if (!narrow) {
    return (
      <nav className="settings-nav" aria-label={t.settings.groupsLabel}>
        {list}
      </nav>
    )
  }
  return (
    <>
      <button type="button" className="settings-nav__toggle" aria-haspopup="dialog" onClick={() => drawer.current?.showModal()}>
        <MenuIcon />
        <span className="settings-nav__title">{current.title}</span>
        {groups.some(({ id }) => dirty(id)) && <UnsavedDot />}
      </button>
      <dialog
        ref={drawer}
        className="settings-drawer"
        aria-label={t.settings.groupsLabel}
        onCancel={(event) => {
          event.preventDefault()
          shut()
        }}
        {...backdrop}
      >
        <nav className="settings-drawer__body" aria-label={t.settings.groupsLabel}>
          <div className="settings-drawer__head">
            <span className="settings-drawer__heading">{t.settings.groupsLabel}</span>
            <button type="button" className="panel__close" aria-label={t.session.closePanel} onClick={shut}>
              <CloseIcon />
            </button>
          </div>
          <div className="settings-drawer__list">{list}</div>
        </nav>
      </dialog>
    </>
  )
}

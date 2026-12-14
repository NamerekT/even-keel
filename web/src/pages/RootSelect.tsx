import type { Notice } from '../../../src/notice/notice.js'
import { t } from '../i18n/index.js'
import { CommandBlock } from '../ui/blocks.js'
import { Select } from '../ui/Select.js'
import { pickedRoot, presentRoots, separatorOf, type FolderPlace } from './machinePicks.js'
import { addFolderOf } from './noticeFix.js'

/** A folder of projects before a name typed in it: muted, cut from the left. */
export function ProjectsDir({ dir, separator = separatorOf(dir) }: { dir: string; separator?: string }) {
  return (
    <span className="project-add__dir" title={dir}>
      <bdi dir="ltr">
        {dir.replace(/[\\/]+$/, '')}
        {separator}
      </bdi>
    </span>
  )
}

/**
 * A machine's folder of projects in front of the folder's name (BTN-2126): a pick where the machine has several on its
 * disk, else the one there is, as words.
 */
export function RootSelect({ place, picked, disabled, onChange }: { place: FolderPlace; picked: string | undefined; disabled?: boolean; onChange: (root: string) => void }) {
  const roots = presentRoots(place)
  const value = pickedRoot(place, picked)
  if (value === null) return null
  if (roots.length < 2) return <ProjectsDir dir={value} />
  return (
    <Select
      className="settings__text settings__text--mono project-add__root"
      label={t.pool.wizard.rootPick}
      value={value}
      options={roots.map((root) => ({ value: root, label: root, ...(root === place.root && { aside: <span className="select__aside">{t.pool.wizard.rootMain}</span> }) }))}
      face={{ label: value }}
      disabled={disabled}
      onChange={onChange}
    />
  )
}

/**
 * Under a refusal of a folder outside the machine's folders of projects (BTN-2126): the command that adds it there, to
 * copy and run on the machine, and "Check again" where the caller can ask anew. Nothing for any other notice.
 */
export function AddFolderHelp({ notice, onRecheck, disabled }: { notice: Notice | null | undefined; onRecheck?: () => void; disabled?: boolean }) {
  const command = addFolderOf(notice)
  if (command === null) return null
  return (
    <div className="add-folder">
      <CommandBlock command={command} />
      {onRecheck !== undefined && (
        <button type="button" className="link-button add-folder__again" disabled={disabled} onClick={onRecheck}>
          {t.wizard.checkAgain}
        </button>
      )}
    </div>
  )
}

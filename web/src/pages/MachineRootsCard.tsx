import { useState } from 'react'
import { addFolderCommand } from '../../../src/link/roots.js'
import type { MachinePage as MachinePageView } from '../../../src/state.js'
import { say, t } from '../i18n/index.js'
import { useCommand } from '../live/useCommand.js'
import { Card, CommandBlock, EmptyState, SectionLabel } from '../ui/blocks.js'
import { ConfirmDialog } from '../ui/ConfirmDialog.js'
import { MoreMenu, type MoreItem } from '../ui/MoreMenu.js'
import { useProjectLabel } from '../ui/ProjectLabel.js'
import { Tipped } from '../ui/Tipped.js'
import { HelpTip } from './settingsParts.js'

type Root = NonNullable<MachinePageView['roots']>[number]

interface RootActions {
  /** A project's name in the reason why a folder stays. */
  label: (project: string) => string
  makeMain: () => void
  remove: () => void
}

/**
 * The ⋯ of a folder of projects (BTN-2126): "Make main" on any but the main one, "Remove" on each. What the machine
 * would refuse is greyed with why: a folder off its disk cannot be main, the main one and one that holds projects stay.
 */
export function rootItems(root: Root, { label, makeMain, remove }: RootActions): MoreItem[] {
  const text = t.machinePage.roots
  const stays = root.main === true ? text.removeMain : root.holds.length > 0 ? text.removeHolds(root.holds.map(label).join(', ')) : undefined
  return [
    ...(root.main === true ? [] : [{ label: text.makeMain, ...(root.missing === true && { problem: text.missingMain }), pick: makeMain }]),
    { label: text.remove, danger: true, ...(stays !== undefined && { problem: stays }), pick: remove },
  ]
}

/**
 * The folders of projects of a machine elsewhere (BTN-2126): each with the projects in it, the main one marked, and
 * the command that adds one on the machine itself. A machine older than the list shows its one folder, nothing to press.
 */
export function MachineRootsCard({ page, reload }: { page: MachinePageView; reload: () => Promise<void> }) {
  const text = t.machinePage.roots
  const { send, sending, failure } = useCommand()
  const [removing, setRemoving] = useState<string | null>(null)
  const label = useProjectLabel()
  const { about, roots } = page
  if (about === null || roots === undefined) return null
  const listed = about.roots !== undefined
  const example = about.os.startsWith('win32') ? 'D:\\Projects' : '/path/to/folder'
  const makeMain = async (folder: string) => {
    if (await send('machines/mainFolder', { machine: page.id, folder })) await reload()
  }
  return (
    <Card title={text.title} titleId="machine-roots">
      {roots.length === 0 ? (
        <EmptyState>{about.cli === undefined ? text.noneOld : text.none}</EmptyState>
      ) : (
        <ul className="machine-page__list">
          {roots.map((root) => (
            <li key={root.folder} className="machine-page__row">
              <span className="machine-page__main">
                <span className="machine-page__root">
                  <bdi className="cap-text" dir="ltr">{root.folder}</bdi>
                  {root.main === true && <span className="tag">{text.main}</span>}
                  {root.missing === true && (
                    <Tipped tip={text.missingTip} inline>
                      <span className="chip chip--paused">{text.missing}</span>
                    </Tipped>
                  )}
                </span>
                <span className="machine-page__root-projects">
                  {root.projects.length === 0 ? text.empty : t.machinePage.projects}
                  {root.projects.map((project) => <span key={project} className="tag">{label(project)}</span>)}
                </span>
              </span>
              {listed && page.online && (
                <MoreMenu
                  quiet
                  label={text.more(root.folder)}
                  disabled={sending}
                  items={rootItems(root, { label, makeMain: () => void makeMain(root.folder), remove: () => setRemoving(root.folder) })}
                />
              )}
            </li>
          ))}
        </ul>
      )}
      {failure !== null && (
        <p role="alert" className="notice notice--error">
          {say(failure)}
        </p>
      )}
      {about.cli !== undefined && (
        <div className="machine-page__root-add">
          <div className="machine-page__root-caption">
            <SectionLabel>{text.add}</SectionLabel>
            <HelpTip text={about.container === true ? `${text.addHint} ${text.addContainer}` : text.addHint} align="start" />
          </div>
          <CommandBlock command={addFolderCommand(about.cli, example)} />
        </div>
      )}
      {removing !== null && <RemoveRoot machine={page.id} folder={removing} reload={reload} onClose={() => setRemoving(null)} />}
    </Card>
  )
}

/** "Remove" asked again: the machine may still refuse it, so why is said in the dialog. */
function RemoveRoot({ machine, folder, reload, onClose }: { machine: string; folder: string; reload: () => Promise<void>; onClose: () => void }) {
  const text = t.machinePage.roots
  const { send, sending, failure } = useCommand()
  const remove = async () => {
    if (!(await send('machines/removeFolder', { machine, folder }))) return
    onClose()
    await reload()
  }
  return (
    <ConfirmDialog
      title={text.removeTitle}
      question={text.removeQuestion(folder)}
      confirm={text.remove}
      cancel={t.machinePage.cancel}
      busy={sending}
      failure={failure === null ? undefined : say(failure)}
      onConfirm={() => void remove()}
      onClose={onClose}
    />
  )
}

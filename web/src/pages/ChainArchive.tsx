import type { ReactNode } from 'react'
import { Link } from 'react-router'
import { isOwnName } from '../../../src/chain/fix.js'
import { t } from '../i18n/index.js'
import type { ChainBlock } from '../state.js'
import type { ArchiveView } from '../ui/archive.js'
import { ResetsBadge } from '../ui/BlockMetrics.js'
import { pressBlock, pressKey } from '../ui/press.js'
import { Lamp } from '../ui/Lamp.js'
import { still } from '../ui/still.js'
import { ArchiveCounts, Divider, SubtasksChip } from './ChainDivider.js'
import { Forge } from './Forge.js'
import type { ArchiveBusy } from '../ui/archiveFeed.js'
import { useArchiveFold } from './useFolds.js'

interface Props {
  archive: ArchiveView<ChainBlock>
  /** The feed's view switch, at the right of its top row (BTN-1041). */
  switcher: ReactNode
  bump: number | undefined
  focus: string
  /** The address search a row's link keeps. */
  rowSearch: string | undefined
  /** The button whose page of older rows is on its way (BTN-1445): it spins, the page's loader does not. */
  busy: ArchiveBusy
  onOpen: () => void
  onMore: () => void
  onFold: () => void
}

/** The archive above the chain: its line, folded or with its unfolded pages under it. */
export function ChainArchive({ archive, switcher, bump, focus, rowSearch, busy, onOpen, onMore, onFold }: Props) {
  const fold = useArchiveFold({ shown: archive.shown, last: archive.archived.at(-1)?.id, bump, onOpen, onMore, onFold })
  const total = archive.shown + archive.hidden
  if (total === 0 && switcher === undefined) return null
  const open = archive.shown > 0 && !fold.folding
  const fixes = archive.shownFixes + archive.hiddenFixes
  // One line for both states: a press keeps the focus on it.
  return (
    <section className="chain__archive">
      <TopRow switcher={switcher}>
        {total > 0 && (
          <Divider
            name={t.chain.archive}
            count={open && archive.hidden > 0 ? t.chain.archiveShown(archive.shown, total) : <ArchiveCounts tasks={total - fixes} fixes={fixes} />}
            hidden={!open}
            bump={bump}
            toggle={
              open
                ? { expanded: true, title: t.chain.foldArchive, run: fold.fold }
                : { expanded: false, title: t.chain.openArchive, run: fold.open, busy: busy === 'open' }
            }
            action={
              open &&
              archive.hidden > 0 && (
                <button
                  type="button"
                  className="chain__more"
                  title={t.chain.loadMore(archive.next, archive.hidden)}
                  aria-busy={busy === 'more' ? 'true' : undefined}
                  onClick={fold.more}
                >
                  {t.chain.archiveMore(archive.next)}
                </button>
              )
            }
          />
        )}
      </TopRow>
      {archive.shown > 0 && (
        <ol ref={fold.listRef} className="chain__archived" inert={fold.folding}>
          {archive.archived.map((block, index) => (
            <ArchivedRow
              key={block.id}
              block={block}
              search={rowSearch}
              milestone={block.milestone !== archive.archived[index - 1]?.milestone ? block.milestone : null}
              focused={block.id === focus}
            />
          ))}
        </ol>
      )}
    </section>
  )
}

/** A row of the unfolded archive: one quiet line, its context resets and its milestone, named only where the milestone changes. */
const ArchivedRow = still(function ArchivedRow({ block, search, milestone, focused }: { block: ChainBlock; search: string | undefined; milestone: string | null; focused: boolean }) {
  return (
    <li {...pressBlock} id={block.id} className={`archived archived--${block.lamp}${focused ? ' archived--focus' : ''}`} data-block={block.id}>
      <span className="archived__head">
        <Lamp lamp={block.lamp} />
        <Link {...pressKey} to={{ search, hash: block.id }} className="archived__key" aria-current={focused ? 'true' : undefined}>
          {block.id}
        </Link>
      </span>
      <span className="archived__title" title={block.title ?? undefined}>
        {block.title}
        {isOwnName(block.id) && <Forge lamp={block.lamp} />}
      </span>
      <span className="archived__side">
        {block.subtasks !== undefined && <SubtasksChip family={block.id} subtasks={block.subtasks} />}
        <ResetsBadge sessions={block.sessions} />
        {milestone !== null && <span className="archived__milestone">{milestone}</span>}
      </span>
    </li>
  )
})

/** The feed's first row: the archive line, the view switch at its right. */
function TopRow({ switcher, children }: { switcher: ReactNode; children: ReactNode }) {
  if (switcher === undefined) return children
  return (
    <div className="chain__top">
      {children}
      <span className="chain__switch">{switcher}</span>
    </div>
  )
}

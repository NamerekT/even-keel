import type { ReactNode } from 'react'
import { ColumnsIcon, EvenKeelIcon, KeyIcon } from './icons.js'

const TRACKER_ICONS: Record<string, () => ReactNode> = { builtin: EvenKeelIcon, huly: BoardsIcon, github: BranchIcon, linear: ChecklistIcon, gitlab: MergeIcon, jira: ColumnsIcon, forgejo: PipelineIcon }

/** A profile's own icon by its kind, a tracker's or a CI's; a key for a kind without one. */
export function TrackerIcon({ kind }: { kind: string }) {
  const Icon = TRACKER_ICONS[kind] ?? KeyIcon
  return <Icon />
}

/** A Forgejo profile: a CI run of three jobs, the last one passed, not Forgejo's mark. */
export function PipelineIcon() {
  return (
    <svg className="icon" viewBox="0 0 16 16" aria-hidden="true">
      <circle cx="3" cy="8" r="1.75" />
      <circle cx="8" cy="8" r="1.75" />
      <circle cx="13" cy="8" r="2.25" />
      <path d="M4.75 8h1.5M9.75 8h1M12 8l.75.75L14 7.25" />
    </svg>
  )
}

/** A Huly profile: four boards of a workspace, not Huly's mark. */
export function BoardsIcon() {
  return (
    <svg className="icon" viewBox="0 0 16 16" aria-hidden="true">
      <rect x="2" y="2" width="5.25" height="5.25" rx="1.25" />
      <rect x="8.75" y="2" width="5.25" height="5.25" rx="1.25" />
      <rect x="2" y="8.75" width="5.25" height="5.25" rx="1.25" />
      <rect x="8.75" y="8.75" width="5.25" height="5.25" rx="1.25" />
    </svg>
  )
}

/** A GitHub profile: a branch that forks off and back, not GitHub's mark. */
export function BranchIcon() {
  return (
    <svg className="icon" viewBox="0 0 16 16" aria-hidden="true">
      <circle cx="4.5" cy="3.25" r="1.5" />
      <circle cx="4.5" cy="12.75" r="1.5" />
      <circle cx="11.5" cy="5.25" r="1.5" />
      <path d="M4.5 4.75v6.5M11.5 6.75c0 2.5-2 3.25-4.5 3.75-1.25.25-2.25.75-2.5 1" />
    </svg>
  )
}

/** A GitLab profile: two lines merging into one arrow, not GitLab's mark. */
export function MergeIcon() {
  return (
    <svg className="icon" viewBox="0 0 16 16" aria-hidden="true">
      <circle cx="4" cy="12.75" r="1.5" />
      <circle cx="12" cy="12.75" r="1.5" />
      <path d="M4 11.25V2M1.75 4.25 4 2l2.25 2.25M12 11.25V10a4 4 0 0 0-4-4H4" />
    </svg>
  )
}

/** A task's pull request: a branch with an arrow back into the main line. */
export function PullRequestIcon() {
  return (
    <svg className="icon" viewBox="0 0 16 16" aria-hidden="true">
      <circle cx="4" cy="3.25" r="1.5" />
      <circle cx="4" cy="12.75" r="1.5" />
      <circle cx="12" cy="12.75" r="1.5" />
      <path d="M4 4.75v6.5M12 11.25V6a1.75 1.75 0 0 0-1.75-1.75H7.5M9.25 2.5 7.5 4.25 9.25 6" />
    </svg>
  )
}

/** A Linear profile: a checklist, not Linear's mark. */
export function ChecklistIcon() {
  return (
    <svg className="icon" viewBox="0 0 16 16" aria-hidden="true">
      <path d="m2.25 4 1.25 1.25L5.75 3M2.25 9.5l1.25 1.25L5.75 8.5M8 4.25h5.75M8 9.75h5.75M8 13.25h3.5" />
    </svg>
  )
}

/** A milestone's changelog draft: a sheet with lines and a pen over its corner. */
export function ChangelogIcon() {
  return (
    <svg className="icon" viewBox="0 0 16 16" aria-hidden="true">
      <path d="M8.5 14.25H4a1.25 1.25 0 0 1-1.25-1.25V3A1.25 1.25 0 0 1 4 1.75h6A1.25 1.25 0 0 1 11.25 3v3" />
      <path d="M5.25 5h3.5M5.25 7.75h2.5" />
      <path d="m13.6 8.4.9.9-4.4 4.4-1.6.4.4-1.6z" />
    </svg>
  )
}

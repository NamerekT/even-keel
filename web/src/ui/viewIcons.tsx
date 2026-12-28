/** Icons of how a list is grouped or sorted and of where a panel stands. `icons.tsx` re-exports them. */

/** The rail's group of quiet projects: an anchor. */
export function AnchorIcon() {
  return (
    <svg className="icon" viewBox="0 0 16 16" aria-hidden="true">
      <circle cx="8" cy="3.25" r="1.5" />
      <path d="M8 4.75V14M5.5 7.25h5" />
      <path d="M2.25 9.25C2.6 12 4.9 14 8 14s5.4-2 5.75-4.75" />
    </svg>
  )
}

/** The rail's group of test projects: a flask. */
export function FlaskIcon() {
  return (
    <svg className="icon" viewBox="0 0 16 16" aria-hidden="true">
      <path d="M5.75 2h4.5M6.5 2v4.25L2.9 12.4A1.1 1.1 0 0 0 3.85 14h8.3a1.1 1.1 0 0 0 .95-1.6L9.5 6.25V2" />
      <path d="M4.75 10h6.5" />
    </svg>
  )
}

/** Home without groups: one plain grid of cards. */
export function GridIcon() {
  return (
    <svg className="icon" viewBox="0 0 16 16" aria-hidden="true">
      <rect x="2.5" y="2.5" width="4.5" height="4.5" rx="1" />
      <rect x="9" y="2.5" width="4.5" height="4.5" rx="1" />
      <rect x="2.5" y="9" width="4.5" height="4.5" rx="1" />
      <rect x="9" y="9" width="4.5" height="4.5" rx="1" />
    </svg>
  )
}

/** The project's feed as the chain: numbered rows in their order. */
export function OrderIcon() {
  return (
    <svg className="icon" viewBox="0 0 16 16" aria-hidden="true">
      <path d="M2.5 2.75v2.5M2 7.25h1.25L2 9.75h1.5M6.5 4h7M6.5 8.5h7M6.5 13h7" />
    </svg>
  )
}

/** The project's feed as its parents: a task with its subtasks hanging under it. */
export function TreeIcon() {
  return (
    <svg className="icon" viewBox="0 0 16 16" aria-hidden="true">
      <rect x="2" y="2" width="5" height="3.5" rx="1" />
      <rect x="8.5" y="7" width="5.5" height="3" rx="1" />
      <rect x="8.5" y="11.5" width="5.5" height="3" rx="1" />
      <path d="M4.5 5.5v7.5h4M4.5 8.5h4" />
    </svg>
  )
}

/** Home grouped by remote: one repository above two clones of it. */
export function ClonesIcon() {
  return (
    <svg className="icon" viewBox="0 0 16 16" aria-hidden="true">
      <circle cx="8" cy="3.25" r="1.75" />
      <circle cx="3.5" cy="12.75" r="1.75" />
      <circle cx="12.5" cy="12.75" r="1.75" />
      <path d="M8 5v2.5M8 7.5 4.5 11.25M8 7.5l3.5 3.75" />
    </svg>
  )
}

/** Home grouped by tracker: a board of three columns. */
export function ColumnsIcon() {
  return (
    <svg className="icon" viewBox="0 0 16 16" aria-hidden="true">
      <rect x="2" y="2.5" width="12" height="11" rx="1.5" />
      <path d="M6 2.5v11M10 2.5v11M3.75 5h.5M7.75 5h.5M7.75 7.25h.5M11.75 5h.5" />
    </svg>
  )
}

/** The backlog with the newest task on top: an arrow down beside bars that shorten. */
export function NewestFirstIcon() {
  return (
    <svg className="icon" viewBox="0 0 16 16" aria-hidden="true">
      <path d="M4 2.75v10.5M1.75 11 4 13.25 6.25 11M8.5 3.5h5.5M8.5 7h4M8.5 10.5h2.5" />
    </svg>
  )
}

/** The backlog with the oldest task on top: an arrow up beside bars that lengthen. */
export function OldestFirstIcon() {
  return (
    <svg className="icon" viewBox="0 0 16 16" aria-hidden="true">
      <path d="M4 13.25V2.75M1.75 5 4 2.75 6.25 5M8.5 5.5h2.5M8.5 9h4M8.5 12.5h5.5" />
    </svg>
  )
}

/** The backlog by priority: three rising bars, as a task's priority mark. */
export function ByPriorityIcon() {
  return (
    <svg className="icon" viewBox="0 0 16 16" aria-hidden="true">
      <path d="M3.5 13v-3M8 13V7M12.5 13V3.5" />
    </svg>
  )
}

/** A side panel at the left, as the sidebar switch of desktop apps: the chat's task panel. */
export function SidebarIcon() {
  return (
    <svg className="icon" viewBox="0 0 16 16" aria-hidden="true">
      <rect x="2" y="2.5" width="12" height="11" rx="1.5" />
      <path d="M6.25 2.5v11M3.75 5.25h1M3.75 7.25h1" />
    </svg>
  )
}

/** A side panel at the right: the tabs beside the chat. */
export function SidePanelIcon() {
  return (
    <svg className="icon" viewBox="0 0 16 16" aria-hidden="true">
      <rect x="2" y="2.5" width="12" height="11" rx="1.5" />
      <path d="M8 2.5v11M8 5.75h6" />
    </svg>
  )
}

/** A panel over the whole window. */
export function ExpandIcon() {
  return (
    <svg className="icon" viewBox="0 0 16 16" aria-hidden="true">
      <path d="M9.5 2.5h4v4M13.5 2.5 9 7M6.5 13.5h-4v-4M2.5 13.5 7 9" />
    </svg>
  )
}

/** And back to its place. */
export function ShrinkIcon() {
  return (
    <svg className="icon" viewBox="0 0 16 16" aria-hidden="true">
      <path d="M13 7H9V3M9 7l4.5-4.5M3 9h4v4M7 9l-4.5 4.5" />
    </svg>
  )
}

/** A small window folded away. */
export function FoldDownIcon() {
  return (
    <svg className="icon" viewBox="0 0 16 16" aria-hidden="true">
      <path d="M3.5 8h9" />
    </svg>
  )
}

/** The two halves of a window change places. */
export function SwapSidesIcon() {
  return (
    <svg className="icon" viewBox="0 0 16 16" aria-hidden="true">
      <path d="M2.5 5.5h11M11 3l2.5 2.5L11 8M13.5 10.5h-11M5 8l-2.5 2.5L5 13" />
    </svg>
  )
}

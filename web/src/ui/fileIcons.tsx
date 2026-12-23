/** An archive: a sheet with a zipper. */
export function ArchiveFileIcon() {
  return (
    <svg className="icon" viewBox="0 0 16 16" aria-hidden="true">
      <rect x="3.75" y="2.25" width="8.5" height="11.5" rx="1" />
      <path d="M8 2.25v1M8 5.25v1" />
      <rect x="6.75" y="8.25" width="2.5" height="3" rx="0.75" />
    </svg>
  )
}

/** A table: a head row and a first column. */
export function TableFileIcon() {
  return (
    <svg className="icon" viewBox="0 0 16 16" aria-hidden="true">
      <rect x="2.25" y="3" width="11.5" height="10" rx="1" />
      <path d="M2.25 6.35h11.5M2.25 9.65h11.5M6 3v10" />
    </svg>
  )
}

export function FolderIcon() {
  return (
    <svg className="icon" viewBox="0 0 16 16" aria-hidden="true">
      <path d="M2 4.25a1 1 0 0 1 1-1h3.1l1.5 1.75H13a1 1 0 0 1 1 1v5.75a1 1 0 0 1-1 1H3a1 1 0 0 1-1-1z" />
    </svg>
  )
}

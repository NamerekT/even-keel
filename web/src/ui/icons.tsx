export * from './trackerIcons.js'
export * from './fileIcons.js'

export function HandoffIcon() {
  return (
    <svg className="icon" viewBox="0 0 16 16" aria-hidden="true">
      <circle cx="2.8" cy="8" r="1.6" />
      <circle cx="13.2" cy="8" r="1.6" />
      <path d="M5.2 8h5.4M8.6 5.8 10.8 8l-2.2 2.2" />
    </svg>
  )
}

export function QuestionIcon() {
  return (
    <svg className="icon" viewBox="0 0 16 16" aria-hidden="true">
      <circle cx="8" cy="8" r="6.25" />
      <path d="M6.2 6.4a1.9 1.9 0 1 1 2.7 1.7c-.6.3-.9.7-.9 1.3" />
      <path d="M8 11.6v.01" />
    </svg>
  )
}

/** More is in the tip: an "i" in a circle. */
export function InfoIcon() {
  return (
    <svg className="icon" viewBox="0 0 16 16" aria-hidden="true">
      <circle cx="8" cy="8" r="6.25" />
      <path d="M8 7.4v4" />
      <path d="M8 4.8v.01" />
    </svg>
  )
}

export function LockIcon() {
  return (
    <svg className="icon" viewBox="0 0 16 16" aria-hidden="true">
      <rect x="3" y="7.25" width="10" height="7" rx="1.5" />
      <path d="M5.25 7.25V5a2.75 2.75 0 0 1 5.5 0v2.25" />
    </svg>
  )
}

export function KeyIcon() {
  return (
    <svg className="icon" viewBox="0 0 16 16" aria-hidden="true">
      <circle cx="4.75" cy="8" r="3" />
      <path d="M7.75 8h6.5M11.5 8v2.75M14.25 8v2.25" />
    </svg>
  )
}

/** Free of charge: a gift box. */
export function GiftIcon() {
  return (
    <svg className="icon" viewBox="0 0 16 16" aria-hidden="true">
      <rect x="2.25" y="5.5" width="11.5" height="3" rx="0.75" />
      <path d="M3.25 8.5v5h9.5v-5M8 5.5v8" />
      <path d="M8 5.5C7 3 4.75 2.75 4.75 4.25 4.75 5.5 8 5.5 8 5.5Zm0 0c1-2.5 3.25-2.75 3.25-1.25C11.25 5.5 8 5.5 8 5.5Z" />
    </svg>
  )
}

export function FlagIcon() {
  return (
    <svg className="icon" viewBox="0 0 16 16" aria-hidden="true">
      <path d="M3.5 14.5V2.5" />
      <path d="M3.5 3h8.5l-2 3 2 3H3.5" />
    </svg>
  )
}

/** Into the chain, which stands to the left of the backlog. */
export function IntoChainIcon() {
  return (
    <svg className="icon" viewBox="0 0 16 16" aria-hidden="true">
      <path d="M2.5 2.5v11" />
      <path d="M13.5 8H5.5M8.75 4.75 5.5 8l3.25 3.25" />
    </svg>
  )
}

/** Out of the chain, back to the backlog at its right: the mirror of `IntoChainIcon`. */
export function OutOfChainIcon() {
  return (
    <svg className="icon" viewBox="0 0 16 16" aria-hidden="true">
      <path d="M13.5 2.5v11" />
      <path d="M2.5 8h8M7.25 4.75 10.5 8l-3.25 3.25" />
    </svg>
  )
}

/** Start or resume the chain: a play triangle. */
export function StartIcon() {
  return (
    <svg className="icon" viewBox="0 0 16 16" aria-hidden="true">
      <path d="M4.5 3v10l8-5z" />
    </svg>
  )
}

/** Hold a video where it is: two bars. */
export function PauseIcon() {
  return (
    <svg className="icon" viewBox="0 0 16 16" aria-hidden="true">
      <path d="M5.5 3.5v9M10.5 3.5v9" />
    </svg>
  )
}

/** A video with its sound: a speaker with waves, or crossed out. */
export function SoundIcon({ off = false }: { off?: boolean }) {
  return (
    <svg className="icon" viewBox="0 0 16 16" aria-hidden="true">
      <path d="M2.5 6.25v3.5h2.25L8 12.5v-9L4.75 6.25z" />
      <path d={off ? 'm10.5 6.25 3.5 3.5M14 6.25l-3.5 3.5' : 'M10.25 6a2.75 2.75 0 0 1 0 4M12 4.25a5.25 5.25 0 0 1 0 7.5'} />
    </svg>
  )
}

/** Stop the chain: a square. */
export function StopIcon() {
  return (
    <svg className="icon" viewBox="0 0 16 16" aria-hidden="true">
      <rect x="3.5" y="3.5" width="9" height="9" rx="1.5" />
    </svg>
  )
}

/** Take the stop back and keep going: two triangles forward. */
export function KeepGoingIcon() {
  return (
    <svg className="icon" viewBox="0 0 16 16" aria-hidden="true">
      <path d="M1.5 4v8L7.5 8zM8.5 4v8l6-4z" />
    </svg>
  )
}

/** The context compacted: two arrows from the corners pointing inwards. */
export function CompactIcon() {
  return (
    <svg className="icon" viewBox="0 0 16 16" aria-hidden="true">
      <path d="M2.5 2.5l4 4M6.5 3.5v3h-3M13.5 13.5l-4-4M9.5 12.5v-3h3" />
    </svg>
  )
}

/** Take a place in the queue: lines with a plus. */
export function EnqueueIcon() {
  return (
    <svg className="icon" viewBox="0 0 16 16" aria-hidden="true">
      <path d="M2.5 4h8M2.5 8h5M2.5 12h5M12 8.5v5M9.5 11h5" />
    </svg>
  )
}

/** A place in the queue, waiting for its turn: a clock. Its hands are separate, so a delivering message turns them (BTN-1393). */
export function ClockIcon() {
  return (
    <svg className="icon" viewBox="0 0 16 16" aria-hidden="true">
      <circle cx="8" cy="8" r="5.75" />
      <path className="clock__minute" d="M8 8V4.75" />
      <path className="clock__hour" d="M8 8l2.25 1.5" />
    </svg>
  )
}

/** A test project: a lab flask. */
export function FlaskIcon() {
  return (
    <svg className="icon" viewBox="0 0 16 16" aria-hidden="true">
      <path d="M6.25 2.25h3.5M6.75 2.25v4L3 12.5a.9.9 0 0 0 .8 1.25h8.4a.9.9 0 0 0 .8-1.25L9.25 6.25v-4" />
      <path d="M4.75 10h6.5" />
    </svg>
  )
}

/** Go to where an entry happened: an arrow to the right. */
export function GoToIcon() {
  return (
    <svg className="icon" viewBox="0 0 16 16" aria-hidden="true">
      <path d="M3 8h9.5M9 4.5 12.5 8 9 11.5" />
    </svg>
  )
}

/** Open elsewhere, in a new tab or app: an arrow up and to the right, centred in its box unlike the "↗" glyph. */
export function OpenOutIcon() {
  return (
    <svg className="icon" viewBox="0 0 16 16" aria-hidden="true">
      <path d="M4.5 11.5 11.5 4.5M6 4.5h5.5V10" />
    </svg>
  )
}

/** Brings a page into this window: an arrow into a frame. */
export function MoveInIcon() {
  return (
    <svg className="icon" viewBox="0 0 16 16" aria-hidden="true">
      <path d="M7 3H4a1.5 1.5 0 0 0-1.5 1.5V12A1.5 1.5 0 0 0 4 13.5h7.5A1.5 1.5 0 0 0 13 12V9M13 3 7.5 8.5M7.5 5v3.5H11" />
    </svg>
  )
}

/** Goes on from something earlier: an arrow down and then to the right, as "↳". */
export function ContinuedIcon() {
  return (
    <svg className="icon" viewBox="0 0 16 16" aria-hidden="true">
      <path d="M4.5 3v4.5a2 2 0 0 0 2 2h6M10 7l2.5 2.5L10 12" />
    </svg>
  )
}

/** Put away into the archive: a box with its lid. */
export function ArchiveIcon() {
  return (
    <svg className="icon" viewBox="0 0 16 16" aria-hidden="true">
      <path d="M2 3h12v3H2zM3 6v7h10V6M6.5 8.75h3" />
    </svg>
  )
}

/** A database: a cylinder of two layers (BTN-2163). */
export function DatabaseIcon() {
  return (
    <svg className="icon" viewBox="0 0 16 16" aria-hidden="true">
      <ellipse cx="8" cy="4" rx="5" ry="1.75" />
      <path d="M3 4v8c0 .97 2.24 1.75 5 1.75s5-.78 5-1.75V4M3 8c0 .97 2.24 1.75 5 1.75S13 8.97 13 8" />
    </svg>
  )
}

/** Search: a magnifier. */
export function SearchIcon() {
  return (
    <svg className="icon" viewBox="0 0 16 16" aria-hidden="true">
      <circle cx="7" cy="7" r="4.25" />
      <path d="m10.25 10.25 3.5 3.5" />
    </svg>
  )
}

/** Text: lines of a paragraph, the last one short — the search bar's "Search descriptions" (BTN-2096). */
export function TextIcon() {
  return (
    <svg className="icon" viewBox="0 0 16 16" aria-hidden="true">
      <path d="M2.75 3.75h10.5M2.75 6.58h10.5M2.75 9.42h10.5M2.75 12.25h6" />
    </svg>
  )
}

export function StackIcon() {
  return (
    <svg className="icon" viewBox="0 0 16 16" aria-hidden="true">
      <path d="M8 2.5 14 5.5 8 8.5 2 5.5z" />
      <path d="M2 8.25 8 11.25l6-3" />
      <path d="M2 11 8 14l6-3" />
    </svg>
  )
}

/** The project's chats: a speech bubble. */
export function ChatIcon() {
  return (
    <svg className="icon" viewBox="0 0 16 16" aria-hidden="true">
      <path d="M3.5 3h9A1.5 1.5 0 0 1 14 4.5v5.5a1.5 1.5 0 0 1-1.5 1.5H7l-3 2.5v-2.5h-.5A1.5 1.5 0 0 1 2 10V4.5A1.5 1.5 0 0 1 3.5 3Z" />
    </svg>
  )
}

/** A message of another session: a speech bubble with an arrow coming in. */
export function PeerInIcon() {
  return (
    <svg className="icon" viewBox="0 0 16 16" aria-hidden="true">
      <path d="M8 3H3.5A1.5 1.5 0 0 0 2 4.5V10a1.5 1.5 0 0 0 1.5 1.5H4V14l3-2.5h5.5A1.5 1.5 0 0 0 14 10V8.5" />
      <path d="M14 2.5 9 7.5M9 4v3.5h3.5" />
    </svg>
  )
}

/** A message to another session: the same bubble with the arrow going out. */
export function PeerOutIcon() {
  return (
    <svg className="icon" viewBox="0 0 16 16" aria-hidden="true">
      <path d="M8 3H3.5A1.5 1.5 0 0 0 2 4.5V10a1.5 1.5 0 0 0 1.5 1.5H4V14l3-2.5h5.5A1.5 1.5 0 0 0 14 10V8.5" />
      <path d="M9 7.5l5-5M10.5 2.5H14V6" />
    </svg>
  )
}

/** Another session ended its turn: a speech bubble with a check. */
export function PeerDoneIcon() {
  return (
    <svg className="icon" viewBox="0 0 16 16" aria-hidden="true">
      <path d="M3.5 3h9A1.5 1.5 0 0 1 14 4.5v5.5a1.5 1.5 0 0 1-1.5 1.5H7l-3 2.5v-2.5h-.5A1.5 1.5 0 0 1 2 10V4.5A1.5 1.5 0 0 1 3.5 3Z" />
      <path d="M5.75 7.25 7.25 8.75l3-3" />
    </svg>
  )
}

/** A notification channel whose kind has no icon of its own: a bell. */
export function BellIcon() {
  return (
    <svg className="icon" viewBox="0 0 16 16" aria-hidden="true">
      <path d="M4 11V7a4 4 0 0 1 8 0v4l1.5 1.5h-11Z" />
      <path d="M6.5 14h3" />
    </svg>
  )
}

/** Settings: two sliders. */
export function SlidersIcon() {
  return (
    <svg className="icon" viewBox="0 0 16 16" aria-hidden="true">
      <path d="M2 4.5h6M11 4.5h3M2 11.5h2M7 11.5h7" />
      <circle cx="9.5" cy="4.5" r="1.5" />
      <circle cx="5.5" cy="11.5" r="1.5" />
    </svg>
  )
}

/** The projects with a chain started: a folder. */
export function ProjectsIcon() {
  return (
    <svg className="icon" viewBox="0 0 16 16" aria-hidden="true">
      <path d="M2 4.25a1 1 0 0 1 1-1h3.1l1.5 1.75H13a1 1 0 0 1 1 1v5.75a1 1 0 0 1-1 1H3a1 1 0 0 1-1-1z" />
    </svg>
  )
}

/** A fix of a red main among the closed tasks: two crossed hammers, as the fix row's mark (`Forge`). */
export function HammersIcon() {
  return (
    <svg className="icon" viewBox="0 0 16 16" aria-hidden="true">
      <path d="m3.5 13.5 8-8M12.5 13.5l-8-8" />
      <path d="m9.75 3.75 2.5 2.5 2-2-2.5-2.5zM6.25 3.75l-2.5 2.5-2-2 2.5-2.5z" />
    </svg>
  )
}

/** Something folded out of sight: a closed eye with a stroke over it. */
export function HiddenIcon() {
  return (
    <svg className="icon" viewBox="0 0 16 16" aria-hidden="true">
      <path d="M2 8s2.25-4 6-4 6 4 6 4-2.25 4-6 4-6-4-6-4z" />
      <circle cx="8" cy="8" r="1.75" />
      <path d="M2.5 13.5 13.5 2.5" />
    </svg>
  )
}

/** Save: a check mark. */
export function CheckIcon() {
  return (
    <svg className="icon" viewBox="0 0 16 16" aria-hidden="true">
      <path d="M3 8.5 6.5 12 13 4.5" />
    </svg>
  )
}

/** A message in the session: two check marks, the second a step to the right. */
export function DoubleCheckIcon() {
  return (
    <svg className="icon" viewBox="0 0 16 16" aria-hidden="true">
      <path d="M1 8.75 4 11.75 10 4.75" />
      <path d="M7.25 11 8 11.75 14 4.75" />
    </svg>
  )
}

/** A message that did not go out: an exclamation mark in a circle. */
export function UnsentIcon() {
  return (
    <svg className="icon" viewBox="0 0 16 16" aria-hidden="true">
      <circle cx="8" cy="8" r="6.25" />
      <path d="M8 4.75v3.75M8 11v.01" />
    </svg>
  )
}

/** Copy: two sheets, one over the other. */
export function CopyIcon() {
  return (
    <svg className="icon" viewBox="0 0 16 16" aria-hidden="true">
      <rect x="5.5" y="5.5" width="8" height="8" rx="1.5" />
      <path d="M10.5 3.5v-.5a1 1 0 0 0-1-1H3.5a1 1 0 0 0-1 1v6a1 1 0 0 0 1 1h.5" />
    </svg>
  )
}

/** Needs a fix: an exclamation mark, for a step's red dot. */
export function BangIcon() {
  return (
    <svg className="icon" viewBox="0 0 16 16" aria-hidden="true">
      <path d="M8 3.5v5.5M8 12.2v.3" />
    </svg>
  )
}

/** A list that opens downwards: a chevron. */
export function ChevronIcon() {
  return (
    <svg className="icon" viewBox="0 0 16 16" aria-hidden="true">
      <path d="m4 6 4 4 4-4" />
    </svg>
  )
}

/** Down to the end of a feed: an arrow down. */
export function DownIcon() {
  return (
    <svg className="icon" viewBox="0 0 16 16" aria-hidden="true">
      <path d="M8 3v10M3.75 8.75 8 13l4.25-4.25" />
    </svg>
  )
}

/** Closer: a magnifier with a plus. */
export function ZoomInIcon() {
  return (
    <svg className="icon" viewBox="0 0 16 16" aria-hidden="true">
      <circle cx="7" cy="7" r="4.25" />
      <path d="m10.25 10.25 3.5 3.5M7 5.25v3.5M5.25 7h3.5" />
    </svg>
  )
}

/** Back to the whole: a magnifier with a minus. */
export function ZoomOutIcon() {
  return (
    <svg className="icon" viewBox="0 0 16 16" aria-hidden="true">
      <circle cx="7" cy="7" r="4.25" />
      <path d="m10.25 10.25 3.5 3.5M5.25 7h3.5" />
    </svg>
  )
}

/** The previous one: a chevron to the left. */
export function PrevIcon() {
  return (
    <svg className="icon" viewBox="0 0 16 16" aria-hidden="true">
      <path d="M10 3.5 5.5 8l4.5 4.5" />
    </svg>
  )
}

/** The next one: a chevron to the right. */
export function NextIcon() {
  return (
    <svg className="icon" viewBox="0 0 16 16" aria-hidden="true">
      <path d="M6 3.5 10.5 8 6 12.5" />
    </svg>
  )
}

/** Back as it was: an arrow turning back. */
export function UndoIcon() {
  return (
    <svg className="icon" viewBox="0 0 16 16" aria-hidden="true">
      <path d="M5.5 3 2.5 6l3 3" />
      <path d="M2.5 6h7a4 4 0 0 1 0 8H7" />
    </svg>
  )
}

/** Back to the value of the level above: an arrow climbing to a bar. */
export function InheritIcon() {
  return (
    <svg className="icon" viewBox="0 0 16 16" aria-hidden="true">
      <path d="M3 2.5h10" />
      <path d="m5 8 3-3 3 3" />
      <path d="M8 5v8.5" />
    </svg>
  )
}

/** Read anew: a circular arrow. */
export function RefreshIcon() {
  return (
    <svg className="icon" viewBox="0 0 16 16" aria-hidden="true">
      <path d="M13 8a5 5 0 1 1-1.5-3.55" />
      <path d="M12 1.5V5H8.5" />
    </svg>
  )
}

/** A limit reset a person may press (BTN-981): an arrow back round a clock's hands. */
export function LimitResetIcon() {
  return (
    <svg className="icon" viewBox="0 0 16 16" aria-hidden="true">
      <path d="M3 8a5 5 0 1 0 1.5-3.55" />
      <path d="M4 1.5V5h3.5" />
      <path d="M8 5.8V8l1.6 1.2" />
    </svg>
  )
}

/** Send a message: an arrow up. */
export function SendIcon() {
  return (
    <svg className="icon" viewBox="0 0 16 16" aria-hidden="true">
      <path d="M8 13V3M3.75 7.25 8 3l4.25 4.25" />
    </svg>
  )
}

/** Insert a command: a slash. */
export function SlashIcon() {
  return (
    <svg className="icon" viewBox="0 0 16 16" aria-hidden="true">
      <path d="M10.5 2.5 5.5 13.5" />
    </svg>
  )
}

/** Dictate into a field: a microphone on its stand. */
export function MicIcon() {
  return (
    <svg className="icon" viewBox="0 0 16 16" aria-hidden="true">
      <rect x="5.75" y="1.75" width="4.5" height="8" rx="2.25" />
      <path d="M3.5 7.5a4.5 4.5 0 0 0 9 0M8 12v2.5" />
    </svg>
  )
}

/** Add a row: a plus. */
export function PlusIcon() {
  return (
    <svg className="icon" viewBox="0 0 16 16" aria-hidden="true">
      <path d="M8 3v10M3 8h10" />
    </svg>
  )
}

/** Close or remove: a cross, drawn centred in its box rather than the "×" glyph that sits off its line box's middle. */
export function CloseIcon() {
  return (
    <svg className="icon" viewBox="0 0 16 16" aria-hidden="true">
      <path d="m4.5 4.5 7 7M11.5 4.5l-7 7" />
    </svg>
  )
}

/** Attach from the camera: a camera body with its lens. */
export function CameraIcon() {
  return (
    <svg className="icon" viewBox="0 0 16 16" aria-hidden="true">
      <path d="M2 5.25h2.75l1.25-1.75h4l1.25 1.75H14v7.25H2z" />
      <circle cx="8" cy="8.75" r="2.25" />
    </svg>
  )
}

/** A camera of moving pictures. */
export function VideoIcon() {
  return (
    <svg className="icon" viewBox="0 0 16 16" aria-hidden="true">
      <rect x="1.75" y="4" width="8.75" height="8" rx="1.75" />
      <path d="m10.5 7.25 3.75-2.25v6L10.5 8.75" />
    </svg>
  )
}

/** Attach from the gallery: a framed picture with a hill and the sun. */
export function PhotoIcon() {
  return (
    <svg className="icon" viewBox="0 0 16 16" aria-hidden="true">
      <rect x="2.25" y="2.25" width="11.5" height="11.5" rx="2" />
      <circle cx="10.25" cy="5.75" r="1.25" />
      <path d="m2.5 12 4-4.25 4.75 6" />
    </svg>
  )
}

/** Attach any file: a sheet with its corner folded and an arrow up. */
export function FileUpIcon() {
  return (
    <svg className="icon" viewBox="0 0 16 16" aria-hidden="true">
      <path d="M7.5 14H3.5V2h5.5l3.5 3.5V8M9 2v3.5h3.5M11.5 14.5v-5M9.5 11.5l2-2 2 2" />
    </svg>
  )
}

/** Attach from the clipboard: a clipboard board with its clip. */
export function PasteIcon() {
  return (
    <svg className="icon" viewBox="0 0 16 16" aria-hidden="true">
      <path d="M5.5 3H4a1.25 1.25 0 0 0-1.25 1.25v8.5A1.25 1.25 0 0 0 4 14h8a1.25 1.25 0 0 0 1.25-1.25v-8.5A1.25 1.25 0 0 0 12 3h-1.5" />
      <rect x="5.5" y="1.75" width="5" height="2.5" rx="0.75" />
      <path d="M5.5 8h5M5.5 10.75h3.5" />
    </svg>
  )
}

/** Remove a row: a bin. */
export function TrashIcon() {
  return (
    <svg className="icon" viewBox="0 0 16 16" aria-hidden="true">
      <path d="M2.5 4.25h11M6.25 4.25V2.75h3.5v1.5M4 4.25l.75 9.25h6.5L12 4.25" />
    </svg>
  )
}

/** Change a value in place: a pencil. */
export function PencilIcon() {
  return (
    <svg className="icon" viewBox="0 0 16 16" aria-hidden="true">
      <path d="M10.75 2.25l3 3-8.5 8.5H2.25v-3zM9.25 3.75l3 3" />
    </svg>
  )
}

/** The groups of a page: three lines. */
export function MenuIcon() {
  return (
    <svg className="icon" viewBox="0 0 16 16" aria-hidden="true">
      <path d="M2.5 4h11M2.5 8h11M2.5 12h11" />
    </svg>
  )
}

/** The rare actions of a card: three dots in a row. */
export function MoreIcon() {
  return (
    <svg className="icon" viewBox="0 0 16 16" aria-hidden="true">
      <circle cx="3.5" cy="8" r="1.25" fill="currentColor" stroke="none" />
      <circle cx="8" cy="8" r="1.25" fill="currentColor" stroke="none" />
      <circle cx="12.5" cy="8" r="1.25" fill="currentColor" stroke="none" />
    </svg>
  )
}

/** Claude Code: a burst of rays. */
export function ClaudeIcon() {
  return (
    <svg className="icon" viewBox="0 0 16 16" aria-hidden="true">
      <path d="M8 1.75v12.5M1.75 8h12.5M3.6 3.6l8.8 8.8M12.4 3.6l-8.8 8.8" />
    </svg>
  )
}

/** Codex: a hexagon with a prompt in it. */
export function CodexIcon() {
  return (
    <svg className="icon" viewBox="0 0 16 16" aria-hidden="true">
      <path d="M8 1.5 13.75 4.75v6.5L8 14.5 2.25 11.25v-6.5Z" />
      <path d="M5.75 6.5 7.5 8l-1.75 1.5M8.75 10h1.75" />
    </svg>
  )
}

/** OpenCode: a square left open on one side, with a cursor in it — not the project's own logo. */
export function OpenCodeIcon() {
  return (
    <svg className="icon" viewBox="0 0 16 16" aria-hidden="true">
      <path d="M13.25 5.75v-3H2.75v10.5h10.5v-3" />
      <path d="M5.5 8h4.5" />
    </svg>
  )
}

/** GitHub Copilot: a pilot's goggles, two lenses on a strap — not GitHub's own logo. */
export function CopilotIcon() {
  return (
    <svg className="icon" viewBox="0 0 16 16" aria-hidden="true">
      <circle cx="5" cy="8.5" r="2.75" />
      <circle cx="11" cy="8.5" r="2.75" />
      <path d="M7.75 8.5h0.5M1 7.5h1.25M13.75 7.5H15" />
    </svg>
  )
}

/** Even Keel itself: the sail and the keel of its logo, drawn in lines. */
export function EvenKeelIcon() {
  return (
    <svg className="icon" viewBox="0 0 16 16" aria-hidden="true">
      <path d="M8.5 1.75v6h4.25ZM7 3.5v4.25H3.75ZM1.75 9.25h12.5l-1.75 2.5h-9ZM7.25 11.75h1.5L8 14.25Z" />
    </svg>
  )
}

/** A code editor app such as VS Code: a window with a side bar and lines of code — not the app's own trademarked logo. */
export function EditorIcon() {
  return (
    <svg className="icon" viewBox="0 0 16 16" aria-hidden="true">
      <rect x="1.75" y="2.5" width="12.5" height="11" rx="1.5" />
      <path d="M5.25 2.5v11M7.75 6h4M7.75 8.25h2.75M7.75 10.5h3.5" />
    </svg>
  )
}

/** Signed in through the agent's CLI: a terminal. */
export function TerminalIcon() {
  return (
    <svg className="icon" viewBox="0 0 16 16" aria-hidden="true">
      <rect x="1.75" y="3" width="12.5" height="10" rx="1.5" />
      <path d="M4.5 6.25 6.5 8l-2 1.75M8 10h3.5" />
    </svg>
  )
}

/** Through the Agent SDK: braces. */
export function BracesIcon() {
  return (
    <svg className="icon" viewBox="0 0 16 16" aria-hidden="true">
      <path d="M6 2.75c-1.5 0-1.75.75-1.75 2v1.5c0 1-.5 1.75-1.5 1.75 1 0 1.5.75 1.5 1.75v1.5c0 1.25.25 2 1.75 2" />
      <path d="M10 2.75c1.5 0 1.75.75 1.75 2v1.5c0 1 .5 1.75 1.5 1.75-1 0-1.5.75-1.5 1.75v1.5c0 1.25-.25 2-1.75 2" />
    </svg>
  )
}

/** Files attached to a message. */
export function PaperclipIcon() {
  return (
    <svg className="icon" viewBox="0 0 16 16" aria-hidden="true">
      <path d="m13.5 7.4-5.6 5.6a3.4 3.4 0 0 1-4.8-4.8l5.9-5.9a2.25 2.25 0 0 1 3.2 3.2l-5.9 5.9a1.1 1.1 0 0 1-1.6-1.6l5.3-5.3" />
    </svg>
  )
}

/** A plugin package: a plug. */
export function PlugIcon() {
  return (
    <svg className="icon" viewBox="0 0 16 16" aria-hidden="true">
      <path d="M6 1.75v3M10 1.75v3" />
      <path d="M3.75 4.75h8.5v2.5a4.25 4.25 0 0 1-8.5 0z" />
      <path d="M8 11.5v2.75" />
    </svg>
  )
}

/** An MCP server package: a rack of two units. */
export function ServerIcon() {
  return (
    <svg className="icon" viewBox="0 0 16 16" aria-hidden="true">
      <rect x="2" y="2.25" width="12" height="5" rx="1.25" />
      <rect x="2" y="8.75" width="12" height="5" rx="1.25" />
      <path d="M4.75 4.75h.01M4.75 11.25h.01M8 4.75h3.25M8 11.25h3.25" />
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

/** Home as a table: a row per project, its colour at the left edge. */
export function RowsIcon() {
  return (
    <svg className="icon" viewBox="0 0 16 16" aria-hidden="true">
      <rect x="2.5" y="2.5" width="11" height="3" rx="1" />
      <rect x="2.5" y="6.5" width="11" height="3" rx="1" />
      <rect x="2.5" y="10.5" width="11" height="3" rx="1" />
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

/** The agent's pointer on a live page: drawn in black and white by its own stylesheet (`liveTab.css`). */
export function AgentPointerIcon() {
  return (
    <svg className="agent-cursor__arrow" viewBox="0 0 20 20" aria-hidden="true">
      <path d="M2 2v14.5l4-3.6 2.6 5.6 2.9-1.3-2.6-5.5 5.6-.4Z" />
    </svg>
  )
}

/** Pointing at one thing: a mouse pointer. */
export function PointerIcon() {
  return (
    <svg className="icon" viewBox="0 0 16 16" aria-hidden="true">
      <path d="M3 2.75 13.25 6.9 8.9 8.7l-1.8 4.55Z" />
    </svg>
  )
}

/** Framing a part of something: the corners of a frame. */
export function FrameIcon() {
  return (
    <svg className="icon" viewBox="0 0 16 16" aria-hidden="true">
      <path d="M2.5 5.5v-3h3M10.5 2.5h3v3M13.5 10.5v3h-3M5.5 13.5h-3v-3" />
    </svg>
  )
}

/** A phone's keyboard: its keys and the space bar. */
export function KeyboardIcon() {
  return (
    <svg className="icon" viewBox="0 0 16 16" aria-hidden="true">
      <rect x="1.5" y="3.75" width="13" height="8.5" rx="1.5" />
      <path d="M4 6.5h.01M6.67 6.5h.01M9.33 6.5h.01M12 6.5h.01M5.5 9.5h5" />
    </svg>
  )
}

/** Signing out: a door and the way out of it. */
export function SignOutIcon() {
  return (
    <svg className="icon" viewBox="0 0 16 16" aria-hidden="true">
      <path d="M9.5 2.75h-6v10.5h6M6.75 8h6.75M11 5.5 13.5 8 11 10.5" />
    </svg>
  )
}

/** A web page: a globe. */
export function WebPageIcon() {
  return (
    <svg className="icon" viewBox="0 0 16 16" aria-hidden="true">
      <circle cx="8" cy="8" r="5.5" />
      <path d="M2.5 8h11M8 2.5c3.2 3.3 3.2 7.7 0 11M8 2.5c-3.2 3.3-3.2 7.7 0 11" />
    </svg>
  )
}

export function DownloadIcon() {
  return (
    <svg className="icon" viewBox="0 0 16 16" aria-hidden="true">
      <path d="M8 2.5v7.5M4.75 7 8 10.25 11.25 7M3 13.25h10" />
    </svg>
  )
}

/** A file: a sheet with its corner folded. */
export function FileIcon() {
  return (
    <svg className="icon" viewBox="0 0 16 16" aria-hidden="true">
      <path d="M9.5 2.5H4.75a1 1 0 0 0-1 1v9a1 1 0 0 0 1 1h6.5a1 1 0 0 0 1-1V5.25ZM9.5 2.5v2.75h2.75" />
    </svg>
  )
}

/** Home grouped by both: groups inside a group. */
export function NestedIcon() {
  return (
    <svg className="icon" viewBox="0 0 16 16" aria-hidden="true">
      <rect x="2" y="2" width="12" height="12" rx="1.5" />
      <rect x="4.5" y="5.5" width="3" height="6" rx="0.75" />
      <rect x="8.5" y="5.5" width="3" height="6" rx="0.75" />
      <path d="M4.5 3.75h3" />
    </svg>
  )
}

/** The providers and their models: a chip with its pins. */
export function ChipIcon() {
  return (
    <svg className="icon" viewBox="0 0 16 16" aria-hidden="true">
      <rect x="4" y="4" width="8" height="8" rx="1.5" />
      <path d="M6.5 6.5h3v3h-3zM6 1.75V4M10 1.75V4M6 12v2.25M10 12v2.25M1.75 6H4M1.75 10H4M12 6h2.25M12 10h2.25" />
    </svg>
  )
}

/** The page's banners: a window with a strip along its top. */
export function PageBannerIcon() {
  return (
    <svg className="icon" viewBox="0 0 16 16" aria-hidden="true">
      <rect x="1.75" y="2.75" width="12.5" height="10.5" rx="1.5" />
      <path d="M1.75 6.75h12.5M4.25 4.75h.01M6.5 4.75h4.5" />
    </svg>
  )
}

/** The stats: three bars of a chart on its base line. */
export function StatsChartIcon() {
  return (
    <svg className="icon" viewBox="0 0 16 16" aria-hidden="true">
      <path d="M2.25 13.75h11.5M4.5 11.25v-3.5M8 11.25V3.5M11.5 11.25v-5.5" />
    </svg>
  )
}

/** The page's theme follows the system: a screen on its stand. */
export function SystemThemeIcon() {
  return (
    <svg className="icon" viewBox="0 0 16 16" aria-hidden="true">
      <rect x="1.75" y="2.75" width="12.5" height="8.5" rx="1.25" />
      <path d="M8 11.25v2M5.25 13.25h5.5" />
    </svg>
  )
}

export function SunIcon() {
  return (
    <svg className="icon" viewBox="0 0 16 16" aria-hidden="true">
      <circle cx="8" cy="8" r="2.75" />
      <path d="M8 1.5v1.25M8 13.25v1.25M1.5 8h1.25M13.25 8h1.25M3.4 3.4l.9.9M11.7 11.7l.9.9M3.4 12.6l.9-.9M11.7 4.3l.9-.9" />
    </svg>
  )
}

const EFFORT_BAR_HEIGHTS = [2, 3.5, 5, 6.5, 8]

/** An effort as five bars of growing height, `level` of them filled; `label` is the effort's word for a screen reader. */
export function EffortBarsIcon({ level, label }: { level: number; label: string }) {
  return (
    <svg className="effort-bars" viewBox="0 0 14 8" role="img" aria-label={label}>
      {EFFORT_BAR_HEIGHTS.map((height, index) => (
        <rect key={height} className={index < level ? undefined : 'effort-bars__off'} x={index * 3} y={8 - height} width="2" height={height} rx="0.5" />
      ))}
    </svg>
  )
}

export function MoonIcon() {
  return (
    <svg className="icon" viewBox="0 0 16 16" aria-hidden="true">
      <path d="M13.5 9.6A5.75 5.75 0 1 1 6.4 2.5a4.6 4.6 0 0 0 7.1 7.1z" />
    </svg>
  )
}

/** "Sent": the arrow before the user's own last message on a chat card, not answered yet (BTN-2069). */
export function SentIcon() {
  return (
    <svg className="icon" viewBox="0 0 16 16" aria-hidden="true">
      <path d="M9.5 4 13.5 8l-4 4M13.5 8H6.5a4 4 0 0 0-4 4v.5" />
    </svg>
  )
}

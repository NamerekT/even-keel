/** Icons of the chats: their messages and the composer. `icons.tsx` re-exports them. */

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

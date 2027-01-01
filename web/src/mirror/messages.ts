/** What the page and the frame of a mirrored tab tell each other (BTN-2369, `docs/browser/mirror.md`). */
import type { DropAt, FrameInfo, TabInput } from '../../../src/browser/live.js'
import type { MirrorHead } from '../../../src/browser/mirror-shape.js'

export type ToFrame =
  /** `assets` — the key the page's pictures are asked for by; told anew once the watch is another. */
  | { t: 'open'; assets: string; phone: boolean; mac: boolean }
  /** The combinations that are Even Keel's (`Mod+Enter`), not the page's. */
  | { t: 'own'; keys: string[] }
  | { t: 'batch'; n: number; head: MirrorHead; body: Uint8Array<ArrayBuffer> }
  | { t: 'parts'; n: number; info: FrameInfo; jpeg: Uint8Array<ArrayBuffer> }

export type KeyDown = Extract<TabInput, { kind: 'key' }>
export type KeyPressed = Pick<KeyboardEvent, 'key' | 'isComposing' | 'altKey' | 'ctrlKey' | 'metaKey' | 'shiftKey'>

export type FromFrame =
  | { t: 'ready' }
  /** The batch or the parts of this number are on the screen; `failed` — the page cannot be drawn here. */
  | { t: 'done'; n: number; failed?: true }
  | { t: 'input'; input: TabInput }
  /** Files of the person's computer were dropped on the page (BTN-2814). */
  | { t: 'drop'; files: File[]; at: DropAt }
  /** A key pressed over the page: a list of the page drawn by Even Keel may take it first. */
  | { t: 'key'; pressed: KeyPressed; input: KeyDown }
  /** The keyboard is the page's now, or no longer. */
  | { t: 'keys'; on: boolean }
  /** The person leaves the page by the keyboard. */
  | { t: 'leave' }
  /** A combination of `own` was pressed over the page. */
  | { t: 'own'; combo: string }

import { useEffect, useImperativeHandle, useReducer, useRef, useState, type ReactNode, type Ref } from 'react'
import { t } from '../i18n/index.js'
import { useCoarsePointer } from '../layout/useCoarsePointer.js'
import { BottomSheet } from '../ui/BottomSheet.js'
import { CameraIcon, CloseIcon, FileUpIcon, PasteIcon, PhotoIcon, PlusIcon, StartIcon } from '../ui/icons.js'
import { sidewaysWheel } from '../ui/sidewaysWheel.js'
import { Tipped } from '../ui/Tipped.js'
import { clipboardPictures, clipboardReader, pickedFiles } from './chatFiles.js'
import { firstFrame } from './InboxImage.js'
import { ATTACH_SOURCES, sheetSources, shortStem, syncUrls, tileOf, type AttachSource, type AttachSourceId } from './fileTiles.js'
import { MediaViewer, type Media } from './MediaViewer.js'
import './composerFiles.css'
import './media.css'

const ICONS: Record<AttachSourceId, ReactNode> = { camera: <CameraIcon />, photos: <PhotoIcon />, files: <FileUpIcon />, library: <PhotoIcon /> }

/** A file's name cut to this many characters on its tile. */
const STEM = 12

/** Any file: what the "+" picks with a mouse. */
export const FILES = ATTACH_SOURCES.find((source) => source.id === 'files')!

interface FileInputProps {
  source: AttachSource
  label: string
  disabled?: boolean
  onFiles: (files: File[]) => void
  ref?: Ref<HTMLInputElement>
}

export function FileInput({ source, label, disabled, onFiles, ref }: FileInputProps) {
  const input = useRef<HTMLInputElement>(null)
  useImperativeHandle(ref, () => input.current!, [])
  useEffect(() => {
    // A picker closed without a file fires a bubbling `cancel` at the input: the sheet or the task card around it,
    // both dialogs, would take it for their own Escape and close (BTN-1907).
    const own = input.current
    const keep = (event: Event) => event.stopPropagation()
    own?.addEventListener('cancel', keep)
    return () => own?.removeEventListener('cancel', keep)
  }, [])
  return (
    <input
      ref={input}
      type="file"
      accept={source.accept}
      capture={source.capture}
      multiple={source.multiple}
      disabled={disabled}
      aria-label={label}
      onChange={(event) => {
        const picked = [...(event.target.files ?? [])]
        event.target.value = ''
        if (picked.length > 0) onFiles(pickedFiles(picked, new Date()))
      }}
    />
  )
}

/**
 * The "+" of a field that takes files; a project chat's has its packages too (`ChatAttach`). With a mouse it opens the file picker at once; on a touch screen it opens a sheet of
 * Camera, Photos and Files (on iOS Camera and one tile of photos or files, `sheetSources`), since a plain file input
 * there offers the camera and the file manager but no gallery, and Paste where the browser can read the clipboard: a phone keyboard's clipboard panel pastes no picture into a textarea.
 * `className` is the look of the field it stands in and `title` the sheet's: the chat's, or the description editor's (BTN-1533).
 */
export function AttachButton({
  sending,
  onAttach,
  className = 'chat__icon',
  title = t.session.chat.attachMenu.title,
}: {
  sending: boolean
  onAttach: (files: File[]) => void
  className?: string
  title?: string
}) {
  const coarse = useCoarsePointer()
  const [menu, setMenu] = useState(false)
  const look = `${className} chat__attach${sending ? ' chat__attach--off' : ''}`
  if (!coarse) {
    return (
      <Tipped inline acts align="start" tip={t.session.chat.attach}>
        <label className={look}>
          <PlusIcon />
          <FileInput source={FILES} label={t.session.chat.attach} disabled={sending} onFiles={onAttach} />
        </label>
      </Tipped>
    )
  }
  return (
    <>
      <button
        type="button"
        className={look}
        aria-label={t.session.chat.attach}
        aria-haspopup="dialog"
        disabled={sending}
        onClick={() => setMenu(true)}
      >
        <PlusIcon />
      </button>
      {menu && (
        <AttachSheet
          title={title}
          onClose={() => setMenu(false)}
          onPick={onAttach}
        />
      )}
    </>
  )
}

interface SheetProps {
  title: string
  onPick: (files: File[]) => void
  onClose: () => void
  /** What stands under the tiles. */
  children?: ReactNode
  /** How much of the sheet shows as it opens, when it is taller (`BottomSheet`). */
  peek?: (sheet: HTMLElement) => number | null
}

export function AttachSheet({ title, onPick, onClose, peek, children }: SheetProps) {
  const [reader] = useState(clipboardReader)
  const [reading, setReading] = useState(false)
  const [note, setNote] = useState<'empty' | 'denied' | null>(null)
  const text = t.session.chat.attachMenu
  return (
    <BottomSheet title={title} className="attach-sheet" onClose={onClose} peek={peek}>
      {(leave) => {
        const take = (files: File[]) => {
          onPick(files)
          leave()
        }
        return (
          <>
            <div className="attach-sheet__tiles">
              {sheetSources(navigator.userAgent).map((source) => (
                <label key={source.id} className="attach-sheet__tile">
                  <span className="attach-sheet__icon">{ICONS[source.id]}</span>
                  {text[source.id]}
                  <FileInput source={source} label={text[source.id]} onFiles={take} />
                </label>
              ))}
              {reader !== null && (
                <button
                  type="button"
                  className="attach-sheet__tile"
                  aria-busy={reading || undefined}
                  onClick={() => {
                    if (reading) return
                    setReading(true)
                    setNote(null)
                    void clipboardPictures(reader, new Date()).then((read) => {
                      setReading(false)
                      if ('files' in read) take(read.files)
                      else setNote(read.problem)
                    })
                  }}
                >
                  <span className="attach-sheet__icon">
                    <PasteIcon />
                  </span>
                  {text.paste}
                </button>
              )}
            </div>
            {note !== null && (
              <p className={`notice attach-sheet__state${note === 'denied' ? ' notice--error' : ''}`} role="status">
                {note === 'empty' ? text.pasteEmpty : text.pasteDenied}
              </p>
            )}
            {children}
          </>
        )
      }}
    </BottomSheet>
  )
}

/** Object URLs of the pictures and videos among `files`, each made once and revoked when its file leaves or the field goes. */
function useFileUrls(files: readonly File[]): ReadonlyMap<File, string> {
  const urls = useRef(new Map<File, string>())
  const [, redraw] = useReducer((count: number) => count + 1, 0)
  useEffect(() => {
    if (syncUrls(urls.current, files, (file) => URL.createObjectURL(file), (url) => URL.revokeObjectURL(url))) redraw()
  }, [files])
  useEffect(() => {
    const own = urls.current
    return () => {
      for (const url of own.values()) URL.revokeObjectURL(url)
      own.clear()
    }
  }, [])
  return urls.current
}

/**
 * The files of the chat field in one strip that scrolls sideways: a picture or a video by its preview, which opens
 * in the viewer from the same object URL, any other file by its extension and name.
 */
export function FileStrip({ files, sending, onRemove }: { files: File[]; sending: boolean; onRemove: (index: number) => void }) {
  const urls = useFileUrls(files)
  const strip = useRef<HTMLUListElement>(null)
  const [open, setOpen] = useState<number | null>(null)
  const media: Media[] = files.flatMap((file) => {
    const url = urls.get(file)
    const { kind } = tileOf(file)
    return url === undefined || kind === 'file' ? [] : [{ kind, name: file.name, url }]
  })
  // The strip has no scrollbar, so it does not grow when one would appear: a mouse wheel scrolls it sideways instead.
  useEffect(() => (strip.current === null ? undefined : sidewaysWheel(strip.current)), [])
  return (
    <>
      <ul ref={strip} className="chat__tray">
        {files.map((file, index) => {
          const tile = tileOf(file)
          const url = urls.get(file)
          const kind = url === undefined ? 'file' : tile.kind
          return (
            <li key={`${file.name}-${index}`} className={`chat__tile chat__tile--${kind}`}>
              {kind !== 'file' && (
                <button
                  type="button"
                  className="chat__view"
                  aria-label={t.session.chat.viewFile(file.name)}
                  onClick={() => setOpen(media.findIndex((each) => each.url === url))}
                >
                  {kind === 'image' && <img className="chat__thumb" src={url} alt="" />}
                  {kind === 'video' && (
                    <>
                      <video className="chat__thumb" src={firstFrame(url!)} muted playsInline preload="metadata" aria-hidden="true" />
                      <span className="chat__play" aria-hidden="true">
                        <StartIcon />
                      </span>
                    </>
                  )}
                </button>
              )}
              {kind === 'file' && (
                <span className="chat__doc" aria-label={file.name}>
                  {tile.ext !== '' && (
                    <span className="chat__ext" aria-hidden="true">
                      {tile.ext}
                    </span>
                  )}
                  <span className="chat__stem" aria-hidden="true">
                    {shortStem(tile.stem, STEM)}
                  </span>
                </span>
              )}
              <button
                type="button"
                className="chat__unfile"
                aria-label={t.session.chat.removeFile(file.name)}
                disabled={sending}
                onClick={() => onRemove(index)}
              >
                <CloseIcon />
              </button>
            </li>
          )
        })}
      </ul>
      {open !== null && open < media.length && <MediaViewer items={media} index={open} onIndex={setOpen} onClose={() => setOpen(null)} />}
    </>
  )
}

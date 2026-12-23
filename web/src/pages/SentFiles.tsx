import { useChatFiles } from './feedFiles.js'
import { ChatFileTile } from './ChatFileTile.js'
import { fileName } from './feedLine.js'
import { FileTile, InboxThumb, VideoThumb } from './Thumbs.js'
import type { TranscriptMedia } from './transcriptMedia.js'

/** An unpacked archive: `saveInbox` ends its path with a separator. */
const isFolder = (file: string): boolean => /[\\/]$/.test(file)

/**
 * The files of a message the user sent — in the feed or still in the mailbox (BTN-1431): pictures and videos as
 * thumbnails, the rest as file tiles, the name under each. By place alone: the sent line names a file by its name, the
 * transcript's by its path (BTN-1390).
 */
export function SentFiles({ files, media, onOpen }: { files: string[]; media: TranscriptMedia; onOpen: (place: number) => void }) {
  const chat = useChatFiles()
  if (files.length === 0) return null
  return (
    <ul className="bubble__files">
      {files.map((file, index) => {
        const place = media.byFile.get(file)
        const item = place === undefined ? undefined : media.items[place]!
        const Shown = item?.kind === 'video' ? VideoThumb : InboxThumb
        return (
          <li key={index}>
            {item !== undefined ? (
              <Shown item={item} onOpen={() => onOpen(place!)} />
            ) : chat === null || isFolder(file) ? (
              <FileTile name={fileName(file)} folder={isFolder(file)} />
            ) : (
              <ChatFileTile file={chat.sent(file)} />
            )}
          </li>
        )
      })}
    </ul>
  )
}

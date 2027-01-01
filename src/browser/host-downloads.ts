/** What the person does with a file a tab took. */
import { fail } from '../notice/notice.js'
import type { DownloadAct } from './download-list.js'
import type { DownloadRecord, DownloadRecords } from './download-records.js'
import { fileInside } from './folder.js'

function recordOf(records: DownloadRecords, project: string, chat: string, id: string): DownloadRecord | undefined {
  const record = records.find(id)
  return record?.project === project && record.chat === chat ? record : undefined
}

/** `Browsers.download`. */
export async function savedDownload(records: DownloadRecords, project: string, chat: string, id: string): Promise<{ path: string; name: string }> {
  const saved = recordOf(records, project, chat, id)
  const found = saved?.path === undefined || saved.root === undefined ? 'gone' : await fileInside(saved.root, saved.path)
  if (saved === undefined || typeof found === 'string') throw fail('browser.fileGone', {})
  return { path: found.path, name: saved.name }
}

/** `Browsers.actDownload`. */
export async function actOnDownload(records: DownloadRecords, project: string, chat: string, id: string, act: DownloadAct): Promise<void> {
  const control = recordOf(records, project, chat, id) === undefined ? undefined : records.control(id)
  if (control === undefined) throw fail('browser.fileGone', {})
  if (act === 'cancel') control.cancel()
  else await control.retry()
}

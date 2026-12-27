import { appDownloads, useAppDownloads } from '../desktop/downloads.js'
import { t } from '../i18n/index.js'
import { Field } from './settingsParts.js'
import './downloadsFolder.css'

/** The folder of the person's downloads, a setting of the app's computer and not of the hub: only the app shows it. */
export function DownloadsFolderField() {
  const app = useAppDownloads()
  if (app === null) return null
  const text = t.shared
  return (
    <Field
      className="settings__field"
      label={text.downloadsFolder}
      hint={text.downloadsFolderHint}
      control={
        <div className="downloads-folder">
          <span className="downloads-folder__path">{app.folder}</span>
          <button type="button" className="button button--small" onClick={() => appDownloads()?.choose()}>
            {text.downloadsFolderChoose}
          </button>
        </div>
      }
    >
      {app.missing && <p className="downloads-folder__missing">{text.downloadsFolderMissing}</p>}
    </Field>
  )
}

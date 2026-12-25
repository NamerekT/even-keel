import updater from 'electron-updater'

const FIRST_MS = 15_000
const EVERY_MS = 6 * 3600_000

export type UpdateAnswer = { kind: 'latest' | 'failed' } | { kind: 'loading'; version: string }

/**
 * The app's updates from the releases on GitHub: downloaded in the background, installed on a restart the person asks
 * for, or when they quit. The version is the installer's own (`latest.yml`), not the release's tag.
 */
export class Updates {
  /** Downloaded and waiting. */
  ready: string | null = null

  constructor(
    /** An app from the sources updates nothing. */
    private readonly packaged: boolean,
    private readonly changed: () => void,
  ) {
    if (!packaged) return
    const { autoUpdater } = updater
    autoUpdater.logger = null
    // Set by itself in a candidate, which would then follow the candidates and miss the release they led to.
    autoUpdater.allowPrerelease = false
    autoUpdater.on('update-downloaded', ({ version }) => {
      this.ready = version
      this.changed()
    })
    // Without the network the next check asks again; a rejected `checkForUpdates` says the same.
    autoUpdater.on('error', () => {})
    setTimeout(() => void this.check(), FIRST_MS)
    setInterval(() => void this.check(), EVERY_MS)
  }

  async check(): Promise<UpdateAnswer> {
    if (!this.packaged) return { kind: 'latest' }
    try {
      const found = await updater.autoUpdater.checkForUpdates()
      found?.downloadPromise?.catch(() => {})
      return found?.isUpdateAvailable === true ? { kind: 'loading', version: found.updateInfo.version } : { kind: 'latest' }
    } catch {
      return { kind: 'failed' }
    }
  }

  install(): void {
    if (this.ready !== null) updater.autoUpdater.quitAndInstall(true, true)
  }
}

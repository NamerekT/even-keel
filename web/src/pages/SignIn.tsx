import { useId, useState, type FormEvent } from 'react'
import { guideUrl } from '../../../src/docs-site.js'
import { noticeOf } from '../../../src/notice/notice.js'
import { say, t } from '../i18n/index.js'
import { whilePressed } from '../live/press.js'
import { Band } from '../ui/blocks.js'
import { chunkOf } from '../ui/chunk.js'
import { FieldStrip } from '../ui/FieldStrip.js'
import { FoldSlot } from '../ui/Fold.js'
import { CameraIcon, KeyIcon } from '../ui/icons.js'
import { LazyWindow } from '../ui/LazyWindow.js'
import { secretInput } from '../ui/secret.js'
import { addPasskey, openedByIp, passkeysWork, signInWithPasskey, type AuthPost, type Refusal } from './passkey.js'
import { HelpTip } from './settingsParts.js'
import { SignInStep } from './SignInStep.js'
import './settings.css'
import './signIn.css'

type Stage = 'form' | 'offer'

/** The camera and the QR decoder load only on "Scan a QR". */
const qrScanChunk = chunkOf(async () => (await import('./QrScanDialog.js')).QrScanDialog)

const INVITE_GUIDE = guideUrl('remote', 'signing-in-on-a-new-device')

/** A wrong key is the key field's strip; a passkey that failed is the band of the whole form. */
interface Failure {
  at: 'key' | 'form'
  text: string
}

/**
 * The page a browser gets before it is in (BTN-1619, `docs/web/sign-in.md`): a passkey in one press, or the owner key;
 * after the key, the offer to add a passkey here. `entered` loads the page anew once the browser holds its cookie.
 * A passkey lives on the host name it was made on: with none for this one (`passkeyHere`), the button gives way to a line.
 * In the desktop app a passkey not picked leads to an invitation: the app may not see one a browser saved (BTN-2470).
 * Where the browser has a camera, "Scan a QR" reads an invitation's code and opens its link in this window (BTN-1657).
 */
export function SignIn({ keySet, passkeyHere, camera, post, entered }: { keySet: boolean; passkeyHere: boolean; camera: boolean; post: AuthPost; entered: () => void }) {
  const [stage, setStage] = useState<Stage>('form')
  const [scanning, setScanning] = useState(false)
  const [key, setKey] = useState('')
  const [busy, setBusy] = useState(false)
  const [failure, setFailure] = useState<Failure | null>(null)
  // Stays once shown: the next try opens the same dialog, and the hint stands in place of the line about an invitation.
  const [inviteHint, setInviteHint] = useState(false)
  const keyId = useId()
  const passkeys = passkeysWork()
  const button = passkeys && passkeyHere

  const run = async (at: Failure['at'], step: () => Promise<void>) => {
    setBusy(true)
    setFailure(null)
    try {
      await whilePressed(step)
    } catch (error) {
      setFailure({ at, text: say(noticeOf(error)) })
    } finally {
      setBusy(false)
    }
  }
  const ended = (outcome: true | Refusal) => {
    if (outcome === true) entered()
    else setFailure({ at: 'form', text: outcome === 'unsupported' ? t.signIn.unsupported : t.signIn.cancelled })
  }
  const withPasskey = () =>
    run('form', async () => {
      const outcome = await signInWithPasskey(post)
      if (outcome === 'cancelled' && window.evenKeelApp !== undefined) setInviteHint(true)
      else ended(outcome)
    })
  const withKey = (event: FormEvent) => {
    event.preventDefault()
    if (key.trim() === '') return
    void run('key', async () => {
      await post('auth/key', { key })
      if (passkeys) setStage('offer')
      else entered()
    })
  }
  const add = () => run('form', async () => ended(await addPasskey(post)))
  const band = (
    <FoldSlot>
      {failure?.at === 'form' && (
        <div className="notice notice--error" role="alert">
          {failure.text}
        </div>
      )}
    </FoldSlot>
  )

  const inviteGuide = (
    <a href={INVITE_GUIDE} target="_blank" rel="noreferrer">
      {t.signIn.noKeyAskLink}
    </a>
  )

  return (
    <main className="sign-in">
      <div className="sign-in__brand">
        <img className="sign-in__logo" src="/favicon.svg" alt="" width={40} height={40} />
        <span className="sign-in__name">Even Keel</span>
      </div>
      {stage === 'form' ? (
        <SignInStep step="form" title={t.signIn.title}>
          {button ? (
            <button type="button" className="button button--primary sign-in__wide" disabled={busy} onClick={() => void withPasskey()}>
              <KeyIcon />
              {t.signIn.passkey}
            </button>
          ) : (
            <p className="sign-in__state">{passkeys ? t.signIn.noPasskeyOnName : openedByIp() ? t.signIn.noPasskeyByIp : t.signIn.noPasskeyHere}</p>
          )}
          {band}
          <FoldSlot>
            {inviteHint && (
              <Band tone="note">
                <span role="status">
                  {t.signIn.cancelledInApp} {inviteGuide}
                </span>
              </Band>
            )}
          </FoldSlot>
          {keySet && (
            <>
              {button && (
                <div className="sign-in__or" aria-hidden="true">
                  {t.signIn.or}
                </div>
              )}
              <form className="sign-in__key" onSubmit={withKey}>
                <span className="settings__head-row">
                  <label className="settings__label" htmlFor={keyId}>
                    {t.signIn.key}
                  </label>
                  <HelpTip text={t.signIn.keyHint} />
                </span>
                <FieldStrip line={failure?.at === 'key' ? { tone: 'error', text: failure.text } : null} fold wide>
                  <input
                    id={keyId}
                    className="settings__text settings__text--mono sign-in__field"
                    {...secretInput()}
                    value={key}
                    disabled={busy}
                    onChange={(event) => setKey(event.target.value)}
                  />
                </FieldStrip>
                <button type="submit" className={button ? 'button sign-in__wide' : 'button button--primary sign-in__wide'} disabled={busy || key.trim() === ''}>
                  {t.signIn.enter}
                </button>
              </form>
            </>
          )}
          {/* A hub without the key lets devices in only by invitation (BTN-1656). */}
          <FoldSlot>
            {!inviteHint && (
              <p className="sign-in__ask">
                {t.signIn.noKeyAsk} {inviteGuide}
              </p>
            )}
          </FoldSlot>
          {camera && (
            <button type="button" className="button sign-in__wide" disabled={busy} onClick={() => setScanning(true)}>
              <CameraIcon />
              {t.signIn.scan}
            </button>
          )}
          {scanning && (
            <LazyWindow chunk={qrScanChunk} size="narrow" label={t.signIn.scanStarting} onClose={() => setScanning(false)}>
              {(QrScanDialog) => <QrScanDialog onFound={(url) => location.assign(url)} onClose={() => setScanning(false)} />}
            </LazyWindow>
          )}
        </SignInStep>
      ) : (
        <SignInStep step="offer" title={t.signIn.offerTitle}>
          <p className="sign-in__desc">{t.signIn.offerHint}</p>
          {band}
          <div className="sign-in__actions">
            <button type="button" className="button" disabled={busy} onClick={entered}>
              {t.signIn.offerLater}
            </button>
            <button type="button" className="button button--primary" disabled={busy} onClick={() => void add()}>
              <KeyIcon />
              {t.signIn.offerAdd}
            </button>
          </div>
        </SignInStep>
      )}
    </main>
  )
}

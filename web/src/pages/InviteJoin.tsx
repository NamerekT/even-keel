import { useEffect, useRef, useState } from 'react'
import type { JoinView } from '../../../src/access/view.js'
import { noticeOf } from '../../../src/notice/notice.js'
import { say, t } from '../i18n/index.js'
import { whilePressed } from '../live/press.js'
import { FoldSlot } from '../ui/Fold.js'
import { KeyIcon } from '../ui/icons.js'
import { Loading } from '../ui/Loader.js'
import { followInvite, pauseOrWake } from './inviteFollow.js'
import { addPasskey, passkeysWork, type AuthPost, type Refusal } from './passkey.js'
import { SignInStep } from './SignInStep.js'
import './settings.css'
import './signIn.css'

/** The new device's screen: the hub's answer, or this browser's own stages around it. */
type Stage = { at: 'opening' } | { at: 'view'; view: JoinView } | { at: 'offer' } | { at: 'failed'; text: string }

/** What each final answer says to the new device. */
const ENDS: Record<Exclude<JoinView['state'], 'waiting' | 'admitted'>, () => string> = {
  declined: () => t.signIn.joinDeclined,
  expired: () => t.signIn.joinExpired,
  cancelled: () => t.signIn.joinCancelled,
  used: () => t.signIn.joinUsed,
  gone: () => t.signIn.joinGone,
}

/**
 * `/invite#<secret>` (BTN-1655, `docs/web/sign-in.md`, "Invitations"): the new device opens the link, shows the two
 * digits and waits for "Let in" on the device that made it; then it is signed in and offered a passkey, as after the key.
 * A browser signed in already does not take the link: another device may be the one it was made for.
 */
export function InviteJoin({
  signedIn,
  link,
  post,
  device,
  entered,
}: {
  signedIn: boolean
  link: string
  post: AuthPost
  /** This browser's own sign-in (`AuthState.device`): a lost answer may have let it in already (BTN-1666). */
  device: () => Promise<string | null>
  entered: () => void
}) {
  const [stage, setStage] = useState<Stage>({ at: 'opening' })
  const [busy, setBusy] = useState(false)
  const [refusal, setRefusal] = useState<string | null>(null)
  const [lost, setLost] = useState(false)
  const following = useRef(false)
  // The hub took the link once: a claim cookie holds the place, so "Try again" waits on it instead of opening anew.
  const opened = useRef(false)

  const follow = async () => {
    if (following.current) return
    following.current = true
    try {
      const view = await followInvite(opened.current ? 'auth/invite/wait' : 'auth/invite/open', {
        link,
        post,
        device,
        pause: (ms) => pauseOrWake(ms),
        visible: () => document.visibilityState === 'visible',
        now: () => Date.now(),
        show: (step) => {
          setLost(step.at === 'trouble')
          if (step.at === 'view') {
            opened.current = true
            setStage({ at: 'view', view: step.view })
          } else if (step.at === 'failed') setStage({ at: 'failed', text: say(step.notice) })
        },
      })
      if (view?.state === 'admitted') {
        if (passkeysWork()) setStage({ at: 'offer' })
        else entered()
      }
    } finally {
      following.current = false
    }
  }

  useEffect(() => {
    if (!signedIn) void follow()
  }, [])

  const add = () => whilePressed(async () => {
    setBusy(true)
    setRefusal(null)
    try {
      const outcome: true | Refusal = await addPasskey(post)
      if (outcome === true) entered()
      else setRefusal(outcome === 'unsupported' ? t.signIn.unsupported : t.signIn.cancelled)
    } catch (error) {
      setRefusal(say(noticeOf(error)))
    } finally {
      setBusy(false)
    }
  })

  return (
    <main className="sign-in">
      <div className="sign-in__brand">
        <img className="sign-in__logo" src="/favicon.svg" alt="" width={40} height={40} />
        <span className="sign-in__name">Even Keel</span>
      </div>
      {signedIn ? (
        <SignInStep step="signedIn" title={t.signIn.joinTitle}>
          <p className="sign-in__desc">{t.signIn.joinSignedIn}</p>
          <a className="button button--primary sign-in__wide" href="/">
            {t.signIn.joinToPage}
          </a>
        </SignInStep>
      ) : stage.at === 'offer' ? (
        <SignInStep step="offer" title={t.signIn.offerTitle}>
          <p className="sign-in__desc">{t.signIn.offerHint}</p>
          <FoldSlot>
            {refusal !== null && (
              <div className="notice notice--error" role="alert">
                {refusal}
              </div>
            )}
          </FoldSlot>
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
      ) : (
        <SignInStep step={stepOf(stage)} title={t.signIn.joinTitle}>
          <JoinBody stage={stage} retry={() => void follow()} />
          <FoldSlot>{lost && <p className="sign-in__desc sign-in__center">{t.signIn.joinReconnecting}</p>}</FoldSlot>
        </SignInStep>
      )}
    </main>
  )
}

/** What the card shows at a stage: the loader stands through the opening and the admission, each answer is a step. */
const stepOf = (stage: Stage): string => (stage.at !== 'view' ? stage.at : stage.view.state === 'admitted' ? 'opening' : stage.view.state)

function JoinBody({ stage, retry }: { stage: Stage; retry: () => void }) {
  if (stage.at === 'opening') return <Loading busy label={t.signIn.joinOpening} fit="block" />
  if (stage.at === 'failed')
    return (
      <>
        <div className="notice notice--error" role="alert">
          {stage.text}
        </div>
        <button type="button" className="button button--primary sign-in__wide" onClick={retry}>
          {t.signIn.joinRetry}
        </button>
      </>
    )
  if (stage.at !== 'view' || stage.view.state === 'admitted') return <Loading busy label={t.signIn.joinOpening} fit="block" />
  const { view } = stage
  if (view.state === 'waiting')
    return (
      <>
        <p className="sign-in__digits" aria-label={view.digits.split('').join(' ')}>
          {view.digits}
        </p>
        <p className="sign-in__desc sign-in__center">{t.signIn.joinDigits}</p>
        <Loading busy label={t.signIn.joinWaiting} fit="block" />
      </>
    )
  return (
    <>
      <div className={view.state === 'declined' ? 'notice notice--error' : 'notice notice--warn'} role="alert">
        {ENDS[view.state]()}
      </div>
      <a className="button sign-in__wide" href="/">
        {t.signIn.joinToSignIn}
      </a>
    </>
  )
}

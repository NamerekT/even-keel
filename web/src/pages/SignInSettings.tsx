import { useEffect, useRef, useState, type ReactNode } from 'react'
import type { DevicesView, DeviceView } from '../../../src/access/view.js'
import { noticeOf, type Notice } from '../../../src/notice/notice.js'
import type { EvenKeelState } from '../../../src/state.js'
import { formatAgo, formatClock, formatFullTime, formatStamp } from '../format.js'
import { say, t } from '../i18n/index.js'
import { useNow } from '../layout/useNow.js'
import { useLive } from '../live/context.js'
import { whilePressed } from '../live/press.js'
import { Band } from '../ui/blocks.js'
import { ConfirmDialog } from '../ui/ConfirmDialog.js'
import { FoldRows, FoldSlot } from '../ui/Fold.js'
import { PlusIcon } from '../ui/icons.js'
import { Loading } from '../ui/Loader.js'
import { PageSizePick, Pager } from '../ui/Pager.js'
import { PAGE_SIZES, setPageSize, usePageSize } from '../ui/pageSize.js'
import { Tipped } from '../ui/Tipped.js'
import { useHeldHeight } from '../ui/useHeldHeight.js'
import { useSteady } from '../ui/useSteady.js'
import { devicePage } from './devicePage.js'
import { liveInvites } from './inviteStage.js'
import { useInvitation } from './useInvitation.js'
import { addPasskey, openedByIp, passkeysWork, type AuthPost } from './passkey.js'
import { PageToken } from './SettingsSecrets.js'
import { FieldNote, Section } from './settingsParts.js'
import './signInSettings.css'

/** How a device signed in: the key, or a passkey with the name it lives on, so two browsers of one kind tell apart. */
function methodOf(device: DeviceView): string {
  if (device.byKey) return t.signIn.byKey
  if (device.byInvite) return t.signIn.byInvite
  return device.passkeyHost === null ? t.signIn.byPasskey : t.signIn.byPasskeyAt(device.passkeyHost)
}

/**
 * The settings group "Sign-in and devices" (BTN-1619, `docs/web/sign-in.md`): the page's names (`addresses`, the
 * group's draft form, BTN-1660), the passkeys, the devices signed in with their "Sign out", and the owner key. Each
 * change but the names is sent at once, no draft.
 */
export function SignInSettings({ state, addresses }: { state: EvenKeelState; addresses: ReactNode }) {
  const { read, query, onDevices } = useLive()
  const [view, setView] = useState<DevicesView | null>(null)
  const [asked, setAsked] = useState(0)
  const [busy, setBusy] = useState(false)
  const [failure, setFailure] = useState<Notice | null>(null)
  const [turningOff, setTurningOff] = useState(false)
  const size = usePageSize()
  // The place of the first row shown, not the page's number: another number of rows keeps that row in sight.
  const [start, setStart] = useState(0)
  const shown = devicePage(view?.devices ?? [], view?.current ?? null, Math.floor(start / size), size)
  const deviceList = useHeldHeight<HTMLDivElement>()
  const steady = useSteady()
  const deviceFoot = useRef<HTMLDivElement>(null)
  const now = useNow(view?.invites.length ? 1000 : 30_000)
  // The service sends no event when a link expires: the page drops its row by its own clock.
  const invites = liveInvites(view?.invites ?? [], now.getTime())

  // A device signed in or out, an invitation opened or decided elsewhere: the service says so on the event stream.
  useEffect(() => onDevices(() => setAsked((count) => count + 1)), [onDevices])

  useEffect(() => {
    let live = true
    read<DevicesView>('auth/devices', {}).then(
      (next) => live && setView(next),
      (error: unknown) => live && setFailure(noticeOf(error)),
    )
    return () => {
      live = false
    }
  }, [asked])

  const post: AuthPost = <T,>(name: string, body: object) => query<T>(name, body as Record<string, unknown>)
  const act = async (step: () => Promise<unknown>, after: () => void = () => setAsked((count) => count + 1)) => {
    setBusy(true)
    setFailure(null)
    try {
      await whilePressed(step)
      after()
    } catch (error) {
      const refusal = noticeOf(error)
      setFailure(refusal)
      // A row of an invitation that ended meanwhile: the new read drops it, the refusal says why.
      if (refusal.code === 'auth.inviteGone') setAsked((count) => count + 1)
    } finally {
      setBusy(false)
    }
  }
  const signOut = () => act(() => post('auth/sign-out', {}), () => location.reload())
  const add = async () => {
    if ((await addPasskey(post)) === 'unsupported') throw new Error(t.signIn.unsupported)
  }
  const invitation = useInvitation(post, () => setAsked((count) => count + 1))
  const made = invitation.made
  const invite = () => act(invitation.start, () => {})
  /** A decision taken on a row; the dialog of the same invitation closes with it. */
  const decide = (name: 'admit' | 'decline' | 'cancel', id: string, close = false) =>
    act(
      () => post(`auth/invites/${name}`, { id }),
      () => {
        if (close) invitation.close()
        setAsked((count) => count + 1)
      },
    )

  return (
    <>
      <FoldSlot>
        {view !== null && !view.keySet && !view.signInOn && (
          <Band
            tone="warn"
            action={
              <button type="button" className="button button--small" disabled={busy} onClick={() => void invite()}>
                {t.signIn.invite}
              </button>
            }
          >
            {t.signIn.unprotected}
          </Band>
        )}
      </FoldSlot>
      {addresses}
      <Loading busy={view === null && failure === null} label={t.signIn.reading} fit="block">
        {view !== null && (
          <>
            <Section title={t.signIn.passkeys} hint={t.signIn.passkeysHint}>
              <FoldSlot>{view.passkeys.length === 0 && <p className="sign-ins__empty">{t.signIn.passkeysEmpty}</p>}</FoldSlot>
              <FoldRows
                className="sign-ins"
                items={view.passkeys.map((passkey) => ({
                  key: passkey.id,
                  children: (
                    <div className="sign-ins__row">
                      <span className="sign-ins__main">
                        <span className="sign-ins__name">{passkey.name}</span>
                        <bdi className="sign-ins__from" dir="ltr">
                          {passkey.host}
                        </bdi>
                      </span>
                      <span className="sign-ins__side">
                        <Tipped tip={formatFullTime(passkey.createdAt)} inline>
                          <span className="sign-ins__when cap-text">{t.signIn.added(formatStamp(passkey.createdAt, now))}</span>
                        </Tipped>
                        <button type="button" className="button button--small" disabled={busy} onClick={() => void act(() => post('auth/passkey/remove', { id: passkey.id }))}>
                          {t.signIn.remove}
                        </button>
                      </span>
                    </div>
                  ),
                }))}
              />
              {openedByIp() ? (
                <p className="sign-ins__empty">{t.signIn.noPasskeyByIp}</p>
              ) : (
                passkeysWork() &&
                view.current !== null && (
                  <div className="sign-ins__actions">
                    <button type="button" className="button" disabled={busy} onClick={() => void act(add)}>
                      <PlusIcon />
                      {t.signIn.add}
                    </button>
                  </div>
                )
              )}
            </Section>
            <Section title={t.signIn.devices} hint={t.signIn.devicesHint}>
              <FoldSlot>{view.devices.length === 0 && <p className="sign-ins__empty">{t.signIn.devicesEmpty}</p>}</FoldSlot>
              {/* A new box for another number of rows: the height held for the old one would stay as an empty room. */}
              <div key={size} ref={deviceList.ref} className={shown.total > PAGE_SIZES[0] ? undefined : 'sign-ins__whole'}>
                {/* Another page of the list is another list: its rows change at once, not one by one. */}
                <FoldRows
                  key={shown.page}
                  className="sign-ins"
                  items={[...(shown.here === null ? [] : [shown.here]), ...shown.rows].map((device) => {
                    const here = device === shown.here
                    const seen = device.seenAt ?? device.createdAt
                    return {
                      key: device.id,
                      children: (
                        <div className="sign-ins__row">
                          <span className="sign-ins__main">
                            <span className="sign-ins__name">
                              {device.device}
                              <span className="tag sign-ins__way">{methodOf(device)}</span>
                            </span>
                            {device.seenFrom !== null && (
                              <bdi className="sign-ins__from" dir="ltr">
                                {device.seenFrom}
                              </bdi>
                            )}
                          </span>
                          <span className="sign-ins__side">
                            <Tipped tip={formatFullTime(seen)} inline>
                              <span className="sign-ins__when cap-text">{formatAgo(seen, now)}</span>
                            </Tipped>
                            {here ? (
                              <span className="tag">{t.signIn.thisDevice}</span>
                            ) : (
                              <button type="button" className="button button--small" disabled={busy} onClick={() => void act(() => post('auth/devices/revoke', { id: device.id }))}>
                                {t.signIn.signOut}
                              </button>
                            )}
                          </span>
                        </div>
                      ),
                    }
                  })}
                />
              </div>
              {shown.total > PAGE_SIZES[0] && (
                <div ref={deviceFoot}>
                  <Pager
                    label={t.signIn.devices}
                    text={t.pager.range(shown.from, shown.to, shown.total)}
                    page={shown.page}
                    last={shown.page === shown.pages - 1}
                    end={shown.pages - 1}
                    touch
                    onPage={(next) => {
                      deviceList.hold()
                      setStart(next * size)
                    }}
                  >
                    <PageSizePick
                      size={size}
                      onPick={(next) => {
                        steady(deviceFoot.current)
                        setStart(shown.page * size)
                        setPageSize(next)
                      }}
                    />
                  </Pager>
                </div>
              )}
              <FoldRows
                className="sign-ins"
                items={view.signedOutIdle.map((gone) => ({
                  key: gone.id,
                  children: (
                    <div className="sign-ins__row sign-ins__row--gone">
                      <span className="sign-ins__main">
                        <span className="sign-ins__name">
                          {gone.device}
                          <span className="tag sign-ins__way">{t.signIn.idleTag}</span>
                        </span>
                        {gone.seenFrom !== null && (
                          <bdi className="sign-ins__from" dir="ltr">
                            {gone.seenFrom}
                          </bdi>
                        )}
                      </span>
                      <span className="sign-ins__side">
                        <Tipped tip={t.signIn.idleSeen(formatFullTime(gone.seenAt))} inline>
                          <span className="sign-ins__when">{t.signIn.idleSignedOut(formatStamp(gone.signedOutAt, now))}</span>
                        </Tipped>
                      </span>
                    </div>
                  ),
                }))}
              />
              <FoldRows
                className="sign-ins"
                items={invites.map((each) => ({
                  key: each.id,
                  children: (
                    <div className="sign-ins__row">
                      <span className="sign-ins__main">
                        <span className="sign-ins__name">
                          {t.signIn.inviteRow}
                          <span className="tag sign-ins__way">{each.opened === null ? t.signIn.inviteUnopened : each.opened.device}</span>
                        </span>
                        <span className="sign-ins__when">{t.signIn.inviteLeft(formatClock(Date.parse(each.expiresAt) - now.getTime()))}</span>
                      </span>
                      <span className="sign-ins__side">
                        {each.opened !== null && (
                          <>
                            <Tipped tip={t.signIn.inviteDigits} inline>
                              <span className="sign-ins__digits">{each.opened.digits}</span>
                            </Tipped>
                            <button type="button" className="button button--small" disabled={busy} onClick={() => void decide('admit', each.id, made?.id === each.id)}>
                              {t.signIn.inviteAdmit}
                            </button>
                            <button type="button" className="button button--small" disabled={busy} onClick={() => void decide('decline', each.id, made?.id === each.id)}>
                              {t.signIn.inviteDecline}
                            </button>
                          </>
                        )}
                        <button type="button" className="button button--small" disabled={busy} onClick={() => void decide('cancel', each.id, made?.id === each.id)}>
                          {t.signIn.inviteCancel}
                        </button>
                      </span>
                    </div>
                  ),
                }))}
              />
              <div className="sign-ins__actions">
                <button type="button" className="button" disabled={busy} onClick={() => void invite()}>
                  <PlusIcon />
                  {t.signIn.invite}
                </button>
                {view.current !== null && view.devices.length > 1 && (
                  <button type="button" className="button" disabled={busy} onClick={() => void act(() => post('auth/devices/revoke-others', {}))}>
                    {t.signIn.signOutOthers}
                  </button>
                )}
                {view.current !== null && (
                  <button type="button" className="button" disabled={busy} onClick={() => void signOut()}>
                    {t.signIn.signOut}
                  </button>
                )}
              </div>
            </Section>
          </>
        )}
      </Loading>
      <FoldSlot>{failure !== null && <FieldNote error={failure} />}</FoldSlot>
      {invitation.dialog(view === null ? undefined : invites, busy)}
      <Section title={t.signIn.ownerKey}>
        {view !== null && !view.keySet && view.signInOn && (
          <>
            <p className="sign-ins__empty">{t.signIn.signInOn}</p>
            <div className="sign-ins__actions">
              <button type="button" className="button" disabled={busy} onClick={() => { setFailure(null); setTurningOff(true) }}>
                {t.signIn.signInOff}
              </button>
            </div>
          </>
        )}
        <PageToken state={state} />
      </Section>
      {turningOff && (
        <ConfirmDialog
          title={t.signIn.signInOff}
          question={t.signIn.signInOffQuestion}
          confirm={t.signIn.signInOffYes}
          cancel={t.signIn.signInOffNo}
          busy={busy}
          // The page's note is behind the window: the refusal shows in it too (EKR-168).
          failure={failure === null ? undefined : say(failure)}
          onConfirm={() => void act(() => post('auth/sign-in/off', {}), () => location.reload())}
          onClose={() => setTurningOff(false)}
        />
      )}
    </>
  )
}

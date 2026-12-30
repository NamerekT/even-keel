import type { FormEvent, KeyboardEvent, ReactNode } from 'react'
import type { AwsProfiles, AzureCredentials, GcloudCredentials } from '../../../src/account/cloud.js'
import type { AccountEntry, AccountView } from '../../../src/account/model.js'
import { intoFolder, onToken, sameChoices, signsOf, WAYS, type Draft, type Way } from '../accountAdd.js'
import type { Provider } from '../accounts.js'
import { t } from '../i18n/index.js'
import { cloudReady, EMPTY_CLOUD } from '../cloudDraft.js'
import { DialogFailure } from '../ui/DialogFailure.js'
import { FieldStrip } from '../ui/FieldStrip.js'
import { CloudFields } from '../layout/CloudFields.js'
import { WayCards, wayText } from '../layout/wayCards.js'
import { SecretField } from './SecretField.js'
import { SignFields } from './SignFields.js'

interface Props {
  provider: Provider
  way: Way
  draft: Draft
  onDraft: (draft: Draft) => void
  onPick: (way: Way) => void
  /** Back to the step before; null — the window opened here. */
  back: (() => void) | null
  sending: boolean
  failure: string | null
  /** A refused long token's own way on (`KeepToken`). */
  keep?: ReactNode
  aws: AwsProfiles | undefined
  readAws: () => void
  gcloud: GcloudCredentials | undefined
  readGcloud: () => void
  azure: AzureCredentials | undefined
  readAzure: () => void
  accounts: AccountEntry[]
  /** Even Keel issues a long token itself: with none pasted the action asks for one. */
  issues: boolean
  onSubmit: (way: Way, draft: Draft) => Promise<void>
}

/** The ways a provider's new account signs in on the hub, as cards to pick one from, what the picked one needs under them, and its one action. */
export function HubWays({ provider, way, draft, onDraft, onPick, back, sending, failure, keep, aws, readAws, gcloud, readGcloud, azure, readAzure, accounts, issues, onSubmit }: Props) {
  const text = wayText(provider, way)
  const key = way.kind === 'key'
  const cloud = way.kind === 'cloud'
  const token = onToken(provider, way, draft)
  const signs = signsOf(provider, way)
  // A token that goes into an account's own folder takes its name too.
  const into = token && intoFolder(draft, sameChoices(accounts)) !== undefined
  // What the way needs and its rule live in the "?" of the heading they belong to: the key, the sign-in, or the way's own.
  const help = [token ? '' : text.next, text.rule].filter((line) => line !== '').join(' ')
  const issuing = token && issues && (draft.token ?? '').trim() === ''
  const ready = !sending && (token ? issuing || (draft.token ?? '').trim() !== '' : key ? draft.key.trim() !== '' : cloud ? cloudReady(draft.cloud ?? EMPTY_CLOUD) : true)
  const submit = (event: FormEvent) => {
    event.preventDefault()
    if (ready) void onSubmit(way, draft)
  }
  // Enter on a picked card does the step's action, as it does in a field.
  const enter = (event: KeyboardEvent<HTMLFormElement>) => {
    if (event.key !== 'Enter' || !(event.target instanceof HTMLInputElement) || event.target.type !== 'radio') return
    event.preventDefault()
    event.currentTarget.requestSubmit()
  }

  return (
    <form className="add-package__form" onSubmit={submit} onKeyDown={enter}>
      <div className="add-package__body">
        <WayCards provider={provider} ways={WAYS[provider]} picked={way} onPick={onPick} help={key || signs ? '' : help} />
        {signs && <SignFields draft={draft} onDraft={onDraft} choices={sameChoices(accounts)} accounts={accounts} failure={failure} keep={keep} hint={help} checking={sending && !issuing} issues={issues} />}
        {key && (
          // A refusal of a key account is about the key (its form, the provider's answer), so it goes under the key.
          <SecretField
            label={t.addAccount.key[way.id === 'token' ? 'token' : 'key']}
            help={help}
            value={draft.key}
            onChange={(value) => onDraft({ ...draft, key: value })}
            line={failure === null ? null : { tone: 'error', text: failure }}
          />
        )}
        {cloud && <CloudFields draft={draft.cloud ?? EMPTY_CLOUD} onDraft={(next) => onDraft({ ...draft, cloud: next })} aws={aws} readAws={readAws} gcloud={gcloud} readGcloud={readGcloud} azure={azure} readAzure={readAzure} />}
        {(key || cloud || token) && !into && (
          <label className="add-package__field">
            <span className="add-package__label">{t.addAccount.name}</span>
            {/* The check's wait is the state of the last field: it is what the button below is waiting on. */}
            <FieldStrip line={(cloud || (token && !issuing)) && sending ? { tone: 'plain', text: token ? t.addAccount.sign.checking : t.addAccount.cloud.checking } : null} fold wide>
              <input
                className="add-package__input"
                value={draft.name}
                onChange={(event) => onDraft({ ...draft, name: event.target.value })}
                autoComplete="off"
                spellCheck={false}
              />
            </FieldStrip>
          </label>
        )}
      </div>
      <DialogFailure>{!key && !token && failure}</DialogFailure>
      <footer className="add-package__foot">
        {back !== null && (
          <button type="button" className="button" disabled={sending} onClick={back}>
            ← {t.account.back}
          </button>
        )}
        <span className="add-package__spacer" />
        <button type="submit" className="button button--primary" disabled={!ready}>
          {issuing ? t.addAccount.sign.get : token ? t.addAccount.sign.action : text.action}
        </button>
      </footer>
    </form>
  )
}

/** A cloud account passed its check: which model answered, then the list with the new card lit. */
export function CloudAdded({ account, before, onDone }: { account: AccountView; before: string[]; onDone: () => void }) {
  const added = account.accounts.find((entry) => entry.cloud !== undefined && !before.includes(entry.key))
  return (
    <>
      <div className="add-package__body" role="status">
        <p className="add-package__label account-add__identity">{t.addAccount.cloud.added}</p>
        <p className="account-add__state">
          {added === undefined
            ? t.addAccount.cloud.waiting
            : added.checkedModel != null
              ? t.addAccount.cloud.answered(added.checkedModel)
              : t.addAccount.cloud.answeredNoModel}
        </p>
        {added?.cloud?.shortLived === true && <p className="notice notice--warn">{t.addAccount.cloud.shortLived[added.cloud.cloud]}</p>}
      </div>
      <footer className="add-package__foot">
        <span className="add-package__spacer" />
        <button type="button" className="button button--primary account-add__use-cli" onClick={onDone}>
          {t.addAccount.cloud.done}
        </button>
      </footer>
    </>
  )
}

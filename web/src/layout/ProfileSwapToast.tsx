import { useState } from 'react'
import { t } from '../i18n/index.js'
import { useLive } from '../live/context.js'
import { Toast, ToastPresence } from '../ui/Toast.js'

/**
 * A move of the default agent replaced the shared launch profile (BTN-2550): said wherever the person moved it from.
 * It stays until closed; a swap made before the page was opened is not told.
 */
export function ProfileSwapToast() {
  const { state } = useLive()
  const swap = state?.config.profileSwap
  // `undefined` until the state is read, so that what it holds already counts as seen.
  const [seen, setSeen] = useState<string | null>()
  if (state !== null && seen === undefined) setSeen(swap?.at ?? null)
  const told = seen === undefined || swap === undefined || swap.at === seen ? null : swap
  return (
    <ToastPresence>
      {told !== null && (
        <Toast
          key={told.at}
          source="Even Keel"
          icon="/favicon.svg"
          title={t.account.profileSwapped(told.from, told.to)}
          body={t.account.profileSwappedWhy(told.from)}
          close={{ label: t.common.close, onClick: () => setSeen(told.at) }}
        />
      )}
    </ToastPresence>
  )
}

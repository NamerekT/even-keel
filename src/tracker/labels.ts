export interface LabelChange {
  add: string[]
  remove: string[]
}

/** The longest meaning of a label, characters (BTN-2279): every session's prompt carries them all. */
export const MEANING_LIMIT = 120

export const labelKey = (name: string): string => name.trim().toLocaleLowerCase()

/** Removals precede additions; the first spelling wins, as in `toTask`. */
export function changedLabels(current: string[], change: LabelChange): string[] {
  const removed = new Set(change.remove.map(labelKey))
  const labels = new Map<string, string>()
  for (const name of [...current.filter((name) => !removed.has(labelKey(name))), ...change.add]) {
    const key = labelKey(name)
    if (key !== '' && !labels.has(key)) labels.set(key, name.trim())
  }
  return [...labels.values()]
}

export interface NamedLabel { id: string; name: string }

/** A label as a tracker with descriptions of labels gives it. */
export interface DescribedLabel { name: string; description?: string | null }

/** The descriptions of labels as `TrackerVocabulary.labelMeanings`; nothing where no label has one. */
export function meaningsOf(labels: readonly DescribedLabel[]): { labelMeanings?: Record<string, string> } {
  const meanings = new Map<string, string>()
  for (const { name, description } of labels) {
    const meaning = (description ?? '').trim()
    if (meaning !== '' && !meanings.has(name)) meanings.set(name, meaning)
  }
  return meanings.size === 0 ? {} : { labelMeanings: Object.fromEntries(meanings) }
}

/** The labels without a description that `meanings` names, ignoring case, each with the text to give it, at most `limit` characters. */
export function undescribed<T extends DescribedLabel>(labels: readonly T[], meanings: Readonly<Record<string, string>>, limit = MEANING_LIMIT): { label: T; description: string }[] {
  const wanted = new Map(Object.entries(meanings).map(([name, meaning]) => [labelKey(name), meaning.trim()]))
  return labels.flatMap((label) => {
    const meaning = [...(wanted.get(labelKey(label.name)) ?? '')]
    if (meaning.length === 0 || (label.description ?? '').trim() !== '') return []
    return [{ label, description: meaning.length > limit ? `${meaning.slice(0, limit - 1).join('')}…` : meaning.join('') }]
  })
}

export async function resolveLabels<T extends { name: string }>(
  current: T[], change: LabelChange, catalog: T[], create: (name: string) => Promise<T>,
): Promise<T[]> {
  const known = new Map<string, T>()
  for (const label of [...current, ...catalog]) if (!known.has(labelKey(label.name))) known.set(labelKey(label.name), label)
  const result: T[] = []
  for (const name of changedLabels(current.map((label) => label.name), change)) {
    const label = known.get(labelKey(name)) ?? await create(name)
    known.set(labelKey(name), label)
    result.push(label)
  }
  return result
}

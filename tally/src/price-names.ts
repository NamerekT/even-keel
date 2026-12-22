/**
 * Which model a price key names (BTN-2228). A key is one model: itself, its dated names, `-latest`, `@<version>` and
 * `[1m]`; a family ends with `*`. The SQL functions `price_key`, `price_name` and `price_covers` are the same rules.
 */

/** A Claude name with its dots made hyphens, as the keys spell it; any other name as it is. */
export function priceKey(model: string): string {
  return model.startsWith('claude-') ? model.replaceAll('.', '-') : model
}

/** The model of a dated or versioned name. `:free` stays: it is another price. */
export function priceName(model: string): string {
  return priceKey(model)
    .replace(/\[1m\]$/, '')
    .replace(/(-latest|@.*|-\d{8}|-\d{4}-\d{2}-\d{2})$/, '')
}

export function priceCovers(key: string, model: string): boolean {
  if (key.endsWith('*')) return priceKey(model).startsWith(priceKey(key.slice(0, -1)))
  return priceKey(key) === priceKey(model) || priceKey(key) === priceName(model)
}

/** The keys without a star that only begin the name of a model no key covers: they were prices of a family before. */
export function narrowedKeys(keys: string[], models: string[]): string[] {
  const uncovered = models.filter((model) => !keys.some((key) => priceCovers(key, model))).map(priceKey)
  return keys.filter((key) => !key.endsWith('*') && uncovered.some((model) => model.startsWith(priceKey(key))))
}

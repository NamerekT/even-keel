/** A retry marker in Markdown: hidden when rendered, visible in the source and counted in its revision. */
export const markerComment = (marker: string): string => `<!-- even-keel:${marker} -->`

export function withMarker(description: string, marker: string | undefined): string {
  if (marker === undefined) return description
  return description.length === 0 ? markerComment(marker) : `${description}\n\n${markerComment(marker)}`
}

/** The description without the marker a create ended it with (BTN-1294): a task that comes back takes its text alone. */
export const withoutMarker = (description: string): string => description.replace(/\s*<!-- even-keel:[^>]* -->\s*$/, '')

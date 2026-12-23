/**
 * The size of each picture once shown, by its address: attachments carry none, and a description back from its editor
 * would jump as its pictures load again (BTN-2233). An attachment's file never changes under its address.
 */
const sizes = new Map<string, { width: number; height: number }>()

export const pictureSize = (src: string) => sizes.get(src)

export function rememberPicture(src: string, { naturalWidth: width, naturalHeight: height }: HTMLImageElement): void {
  // An SVG without a size of its own reports none.
  if (width > 0 && height > 0) sizes.set(src, { width, height })
}

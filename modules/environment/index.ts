import { inspect } from './driver'
import { preview } from './mode'
/** Isolate test data even if the host does not permit simulation. */
export const previewBuild: boolean = preview
/** Unidentified hosts are always treated as production. */
export function isPreview() {
  if (!preview) return false
  try {
    return inspect()
  } catch {
    return false
  }
}

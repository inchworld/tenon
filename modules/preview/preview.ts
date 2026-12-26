import type { AdDriver, Video } from '../ad-driver/index'
import { isPreview } from '../environment/index'
export type Outcome = 'completed' | 'cancelled' | 'unavailable' | 'noFill'
export function previewAd(outcome: Outcome): AdDriver | undefined {
  if (!isPreview()) return
  return {
    supported: () => outcome !== 'unavailable',
    create() {
      if (outcome === 'noFill') return undefined
      let close: Parameters<Video['onClose']>[0] | undefined
      return {
        async load() {},
        async show() {
          await Promise.resolve()
          close?.({ isEnded: outcome === 'completed' })
        },
        onClose(fn) {
          close = fn
        },
        offClose() {
          close = undefined
        },
        onError() {},
      }
    },
    reset() {},
  }
}

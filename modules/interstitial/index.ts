import { create } from './driver'
import { createScope } from '../core/index'
import { claimFullscreen } from '../fullscreen/index'
export interface Interstitial {
  load?(): Promise<unknown>
  show(): Promise<unknown>
  destroy?(): void
  onError(fn: () => void): void
  offError?(fn: () => void): void
  onClose(fn: () => void): void
  offClose?(fn: () => void): void
}
export type InterstitialStatus = 'closed' | 'busy' | 'unavailable' | 'error' | 'timeout' | 'disposed'
export function createInterstitial(adUnitId: string, timeoutMs = 120000) {
  let disposed = false,
    cancel: (() => void) | undefined
  return {
    async show(): Promise<InterstitialStatus> {
      if (disposed) return 'disposed'
      if (!adUnitId) return 'unavailable'
      const unlock = claimFullscreen()
      if (!unlock) return 'busy'
      const scope = createScope()
      scope.own(unlock)
      return new Promise((resolve) => {
        const finish = (s: InterstitialStatus) => {
          if (scope.disposed) return
          cancel = undefined
          scope.dispose()
          resolve(s)
        }
        cancel = () => finish('disposed')
        try {
          const ad: Interstitial | undefined = create(adUnitId)
          if (!ad) return finish('unavailable')
          const close = () => finish('closed'),
            fail = () => finish('error')
          scope.own(() => ad.destroy?.())
          scope.own(() => ad.offClose?.(close))
          scope.own(() => ad.offError?.(fail))
          scope.after(timeoutMs, () => finish('timeout'))
          ad.onClose(close)
          ad.onError(fail)
          if (!scope.disposed)
            void Promise.resolve(ad.load?.())
              .then(() => (scope.disposed ? undefined : ad.show()))
              .catch(fail)
        } catch {
          finish('error')
        }
      })
    },
    dispose() {
      disposed = true
      cancel?.()
    },
  }
}

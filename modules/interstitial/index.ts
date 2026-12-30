/**
 * @summary 插屏广告与激励视频互斥。
 * @keywords 广告 插屏
 * @support web unsupported 无插屏广告
 * @limit 与激励视频共享全屏锁；空 ID unavailable；早于展示的关闭忽略。
 * @example examples/release.ts
 * @verify busy、超时、关闭/失败、销毁清理。
 */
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
          let showing = false
          const close = () => showing && finish('closed'),
            fail = () => finish('error')
          scope.own(() => {
            void Promise.resolve(ad.destroy?.()).catch(() => {})
          })
          scope.own(() => ad.offClose?.(close))
          scope.own(() => ad.offError?.(fail))
          scope.after(timeoutMs, () => finish('timeout'))
          if (scope.disposed) return
          ad.onClose(close)
          if (scope.disposed) return
          ad.onError(fail)
          if (!scope.disposed)
            void Promise.resolve(ad.load?.())
              .then(() => {
                if (scope.disposed) return
                showing = true
                return ad.show()
              })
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

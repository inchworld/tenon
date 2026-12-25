import { driver } from './driver'
import { claimFullscreen } from '../fullscreen/index'
import { createScope, type Clock } from '../core/index'

export type RewardedStatus =
  'completed' | 'cancelled' | 'unavailable' | 'busy' | 'timeout' | 'error' | 'disposed'
export interface RewardedResult {
  readonly status: RewardedStatus
  readonly placement: string
  readonly requestId: string
  readonly code?: string
}
export interface RewardedAds {
  isSupported(): boolean
  showRewarded(placement: string): Promise<RewardedResult>
  dispose(): void
}
export interface Video {
  load(): Promise<unknown>
  show(): Promise<unknown>
  onClose(fn: (result?: { isEnded?: boolean; adUnitId?: string }) => void): void
  offClose?(fn: Function): void
  onError(fn: (error: unknown) => void): void
  offError?(fn: Function): void
  destroy?(): void | Promise<unknown>
}
export interface AdDriver {
  supported(): boolean
  create(adUnitId: string): Video | undefined
  reset(video: Video): void
}
let sequence = 0

/** One in-flight request across all services. Timeout is a watchdog, never a reward. */
export function createAds(
  units: Readonly<Record<string, string>>,
  options: {
    driver?: AdDriver
    timeoutMs?: number
    clock?: Clock
  } = {},
): RewardedAds {
  const host: AdDriver = options.driver ?? driver
  let disposed = false
  let abort: (() => void) | undefined
  return {
    isSupported: () => !disposed && host.supported(),
    showRewarded(placement) {
      const requestId = String(++sequence)
      const result = (status: RewardedStatus, code?: string): RewardedResult => ({
        status,
        requestId,
        placement,
        ...(code ? { code } : {}),
      })
      if (disposed) return Promise.resolve(result('disposed'))
      const id = units[placement]
      if (!id || typeof id !== 'string') return Promise.resolve(result('unavailable'))
      const unlock = claimFullscreen()
      if (!unlock) return Promise.resolve(result('busy'))
      return new Promise((resolve) => {
        const scope = createScope(options.clock)
        function finish(status: RewardedStatus, code?: string) {
          if (scope.disposed) return
          scope.dispose()
          abort = undefined
          unlock?.()
          resolve(result(status, code))
        }
        function fail(error: unknown) {
          const e = error as { errCode?: number; code?: string; message?: string }
          const code = String(e?.errCode ?? e?.code ?? e?.message ?? error)
          finish(['1004', 'NO_FILL'].includes(code) ? 'unavailable' : 'error', code)
        }
        abort = () => finish('disposed')
        try {
          if (!host.supported()) return finish('unavailable')
          const video = host.create(id)
          if (!video) return finish('unavailable')
          scope.own(() => host.reset(video))
          let showing = false
          const close = (data?: { isEnded?: boolean; adUnitId?: string }) => {
            if (showing && (!data?.adUnitId || data.adUnitId === id))
              finish(data?.isEnded === true ? 'completed' : 'cancelled')
          }
          scope.after(options.timeoutMs ?? 120000, () => finish('timeout'))
          scope.own(() => video.offClose?.(close))
          video.onClose(close)
          scope.own(() => video.offError?.(fail))
          video.onError(fail)
          if (!scope.disposed)
            void video
              .load()
              .then(() => {
                if (scope.disposed) return
                showing = true
                return video.show()
              })
              .catch(fail)
        } catch (e) {
          fail(e)
        }
      })
    },
    dispose() {
      disposed = true
      abort?.()
    },
  }
}

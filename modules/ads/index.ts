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
  isSupported(placement?: string): boolean
  showRewarded(placement: string, onShown?: () => void): Promise<RewardedResult>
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
    /** Start show() in the click handler. Retry once after loading a cold instance. */
    showFirst?: boolean
  } = {},
): RewardedAds {
  const host: AdDriver = options.driver ?? driver
  const unit = (key: string) =>
    Object.prototype.hasOwnProperty.call(units, key) && typeof units[key] === 'string'
      ? units[key].trim()
      : ''
  let disposed = false
  let abort: (() => void) | undefined
  return {
    isSupported: (key) => !disposed && host.supported() && (key === undefined || !!unit(key)),
    showRewarded(placement, onShown) {
      const requestId = String(++sequence)
      const result = (status: RewardedStatus, code?: string): RewardedResult => ({
        status,
        requestId,
        placement,
        ...(code ? { code } : {}),
      })
      if (disposed) return Promise.resolve(result('disposed'))
      const id = unit(placement)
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
          let showing = false,
            notified = false
          function shown() {
            if (scope.disposed || notified) return
            notified = true
            try {
              onShown?.()
            } catch {
              /* Telemetry cannot affect rewards. */
            }
          }
          const close = (data?: { isEnded?: boolean; adUnitId?: string }) => {
            if (!scope.disposed && showing && (!data?.adUnitId || data.adUnitId === id)) {
              shown()
              finish(data?.isEnded === true ? 'completed' : 'cancelled')
            }
          }
          scope.after(options.timeoutMs ?? 120000, () => finish('timeout'))
          scope.own(() => video.offClose?.(close))
          video.onClose(close)
          scope.own(() => video.offError?.(fail))
          video.onError(fail)
          const show = () => {
            if (scope.disposed) return
            showing = true
            return video.show().then(shown)
          }
          const load = () => {
            if (scope.disposed) return
            showing = false
            return video.load().then(show)
          }
          if (options.showFirst) void show()?.catch(load).catch(fail)
          else void load()?.catch(fail)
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

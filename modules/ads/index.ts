/**
 * @summary 激励视频（disabled/mock/real）三模式、单飞、超时与诊断。
 * @keywords 广告 激励视频 复活 看广告 双倍奖励 rewarded video revive
 * @support web preview 仅允许的预览环境可模拟，正式版无真实广告
 * @limit mock 仅在允许预览环境生效；只有 isEnded === true 才 completed；同一时刻一个请求；切局后资格由游戏核对。
 * @example examples/reward.ts
 * @verify mock 环境限制、连点 busy、取消/无填充/超时、切局不发奖、诊断。
 */
import { driver } from './driver'
import { claimFullscreen } from '../fullscreen/index'
import { createScope, type Clock } from '../core/index'
import { previewAd, type Outcome } from '../preview/index'
import type { AdDriver, Video } from '../ad-driver/index'
export type { AdDriver, Video } from '../ad-driver/index'

type Units = Readonly<Record<string, string>>
export type AdMode = 'disabled' | 'mock' | 'real'
export interface AdsConfig {
  readonly mode: AdMode
  /** Declare placements even in mock mode. Their IDs may be empty during development. */
  readonly units: Units
  /** Only used by mock mode in a permitted preview. Defaults to completed. */
  readonly mockOutcome?: Outcome
}

// A legacy placement can itself be named "mode" or "units".
function configured(value: Units | AdsConfig): value is AdsConfig {
  return Object.prototype.hasOwnProperty.call(value, 'units') && typeof value.units !== 'string'
}

export type RewardedStatus =
  'completed' | 'cancelled' | 'unavailable' | 'busy' | 'timeout' | 'error' | 'disposed'
export interface RewardedResult {
  readonly status: RewardedStatus
  readonly placement: string
  readonly requestId: string
  readonly code?: string
}
export interface AdDiagnostic extends RewardedResult {
  readonly loadMs: number
  /** Includes time watching, starting at show(). */
  readonly showMs: number
  readonly totalMs: number
}
export interface RewardedAds {
  isSupported(placement?: string): boolean
  showRewarded(placement: string, onShown?: () => void): Promise<RewardedResult>
  dispose(): void
}
let sequence = 0
// A singleton interrupted before close may still emit a previous attempt's event.
const interrupted = new WeakSet<Video>()

/** One in-flight request across all services. Timeout is a watchdog, never a reward. */
export function createAds(
  config: Units | AdsConfig,
  options: {
    driver?: AdDriver
    timeoutMs?: number
    clock?: Clock
    /** Start show() in the click handler. Retry once after loading a cold instance. */
    showFirst?: boolean
    now?: () => number
    diagnostic?: (event: AdDiagnostic) => void
  } = {},
): RewardedAds {
  const explicit = configured(config)
  const {
    mode,
    units,
    mockOutcome = 'completed',
  }: AdsConfig = explicit ? config : { mode: 'real', units: config }
  // A blocked preview must never fall back to the real platform or an injected driver.
  const host: AdDriver | undefined =
    mode === 'mock' ? previewAd(mockOutcome) : mode === 'real' ? (options.driver ?? driver) : undefined
  function unit(key: string) {
    if (!units || !Object.prototype.hasOwnProperty.call(units, key) || typeof units[key] !== 'string')
      return ''
    return mode === 'mock' ? key.trim() : units[key].trim()
  }
  let disposed = false
  let abort: (() => void) | undefined
  return {
    isSupported: (key) =>
      !disposed &&
      !!host &&
      host.supported() &&
      (key === undefined ? !explicit || Object.keys(units ?? {}).some(unit) : !!unit(key)),
    showRewarded(placement, onShown) {
      const requestId = String(++sequence)
      const now = () => {
        if (!options.diagnostic) return 0
        try {
          const time = options.now?.() ?? Date.now()
          return Number.isFinite(time) ? time : 0
        } catch {
          return 0
        }
      }
      const began = now()
      let phase: 'load' | 'show' | undefined,
        changed = began,
        loadMs = 0,
        showMs = 0
      function mark(next?: typeof phase) {
        const end = now(),
          elapsed = Math.max(0, end - changed)
        if (phase === 'load') loadMs += elapsed
        if (phase === 'show') showMs += elapsed
        phase = next
        changed = end
      }
      const result = (status: RewardedStatus, code?: string): RewardedResult => {
        const value = {
          status,
          requestId,
          placement,
          ...(code ? { code } : {}),
        }
        if (options.diagnostic) {
          mark()
          const event = { ...value, loadMs, showMs, totalMs: Math.max(0, changed - began) }
          try {
            void Promise.resolve(options.diagnostic(event)).catch(() => {})
          } catch {
            /* Observation cannot change eligibility. */
          }
        }
        return value
      }
      if (disposed) return Promise.resolve(result('disposed'))
      const id = unit(placement)
      if (!host || !id) return Promise.resolve(result('unavailable'))
      const unlock = claimFullscreen()
      if (!unlock) return Promise.resolve(result('busy'))
      return new Promise((resolve) => {
        const scope = createScope(options.clock)
        let notified = false
        function shown() {
          if (!onShown || notified) return
          notified = true
          try {
            void Promise.resolve(onShown()).catch(() => {})
          } catch {
            /* Telemetry cannot affect rewards. */
          }
        }
        function finish(status: RewardedStatus, code?: string) {
          if (scope.disposed) return
          scope.dispose()
          abort = undefined
          if (status === 'completed' || status === 'cancelled') shown()
          unlock?.()
          resolve(result(status, code))
        }
        function fail(error: unknown) {
          if (scope.disposed) return
          let code: string
          try {
            const e = error as { errCode?: number; code?: string; message?: string }
            code = String(e?.errCode ?? e?.code ?? e?.message ?? error)
          } catch {
            return finish('error')
          }
          finish(['1004', 'NO_FILL'].includes(code) ? 'unavailable' : 'error', code)
        }
        abort = () => finish('disposed')
        try {
          if (!host.supported()) return finish('unavailable')
          if (scope.disposed) return
          const video = host.create(id)
          if (!video) return finish('unavailable')
          let showing = false
          scope.own(() => {
            if (showing) interrupted.add(video)
            void Promise.resolve(host.reset(video)).catch(() => {})
          })
          const close = (data?: { isEnded?: boolean; adUnitId?: string }) => {
            if (scope.disposed || !showing || interrupted.has(video)) return
            try {
              if (data?.adUnitId && data.adUnitId !== id) return
              showing = false
              finish(data?.isEnded === true ? 'completed' : 'cancelled')
            } catch (error) {
              fail(error)
            }
          }
          scope.after(options.timeoutMs ?? 120000, () => finish('timeout'))
          if (scope.disposed) return
          scope.own(() => video.offClose?.(close))
          video.onClose(close)
          if (scope.disposed) return
          scope.own(() => video.offError?.(fail))
          video.onError(fail)
          const show = () => {
            if (scope.disposed) return
            showing = true
            mark('show')
            return video.show().then(() => {
              if (scope.disposed) return
              interrupted.delete(video)
              shown()
            })
          }
          const load = () => {
            if (scope.disposed) return
            showing = false
            mark('load')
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

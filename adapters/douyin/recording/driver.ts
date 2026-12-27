import type { Recorder } from './index'
import { invoke, type Callbacks } from '../bridge/index'
import { createScope } from '../core/index'
type Clip = { videoPath: string }
type Stop = (e: Clip) => void
type Fail = (e: unknown) => void
declare const tt: {
  getGameRecorderManager?(): {
    onStop(fn: Stop): void
    offStop?(fn: Stop): void
    onError(fn: Fail): void
    offError?(fn: Fail): void
    start(options: { duration: number }): void
    stop(): void
  }
  shareAppMessage?(
    o: Callbacks<void> & {
      cancel: () => void
      channel: string
      title: string
      query?: string
      extra: { videoPath: string }
    },
  ): void
}
// Some managers only expose onStop or onError without a matching off method.
// Keep one native callback per such event, retaining only the active session.
function sharedHook<T>() {
  type Listener = (value: T) => void
  type Register = (listener: Listener) => void
  type Slot = { current?: Listener }
  const slots = new WeakMap<object, Slot>()
  function install(register: Register) {
    const slot: Slot = {}
    register((value) => slot.current?.(value))
    return slot
  }
  return (native: object, register: Register, listener: Listener) => {
    let slot = slots.get(native)
    if (!slot) {
      slot = install(register)
      slots.set(native, slot)
    }
    slot.current = listener
    return () => {
      if (slot.current === listener) slot.current = undefined
    }
  }
}
const sharedStop = sharedHook<Clip>()
const sharedError = sharedHook<unknown>()
export function recorder(): (Recorder & { identity: object }) | undefined {
  const native = typeof tt !== 'undefined' ? tt.getGameRecorderManager?.() : undefined
  if (!native) return
  return {
    identity: native,
    start(duration, done, fail) {
      const stop: Stop = ({ videoPath }) => {
        if (!videoPath) return fail(Error('Missing video'))
        done({
          async share({ title, query }) {
            await invoke<void>(
              tt.shareAppMessage
                ? (cb) =>
                    tt.shareAppMessage!({
                      ...cb,
                      cancel: () => cb.fail(Error('cancelled')),
                      title,
                      query,
                      channel: 'video',
                      extra: { videoPath },
                    })
                : undefined,
              120000,
            )
            return { status: 'confirmed', hide: () => {} }
          },
        })
      }
      const scope = createScope()
      try {
        if (native.offStop) {
          scope.own(() => native.offStop?.(stop))
          native.onStop(stop)
        } else scope.own(sharedStop(native, (fn) => native.onStop(fn), stop))
        if (native.offError) {
          scope.own(() => native.offError?.(fail))
          native.onError(fail)
        } else scope.own(sharedError(native, (fn) => native.onError(fn), fail))
        native.start({ duration })
        return scope.dispose
      } catch (e) {
        scope.dispose()
        throw e
      }
    },
    stop: () => native.stop(),
  }
}

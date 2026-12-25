import type { Recorder } from './index'
import { invoke, type Callbacks } from '../bridge/index'
type Stop = (e: { videoPath: string }) => void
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
export function recorder(): Recorder | undefined {
  const native = typeof tt !== 'undefined' ? tt.getGameRecorderManager?.() : undefined
  if (!native) return
  return {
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
      const release = () => {
        native.offStop?.(stop)
        native.offError?.(fail)
      }
      try {
        native.onStop(stop)
        native.onError(fail)
        native.start({ duration })
        return release
      } catch (e) {
        release()
        throw e
      }
    },
    stop: () => native.stop(),
  }
}

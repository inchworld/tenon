import type { Recorder } from './index'
import { createScope } from '../core/index'
type Listener = (event: { duration?: number }) => void
interface Native {
  on(name: string, fn: Listener): void
  off(name: string, fn: Listener): void
  start(options: { duration: number }): Promise<unknown>
  stop(): Promise<unknown>
  isFrameSupported?(): boolean
}
declare const wx: {
  getGameRecorder?(): Native
  createGameRecorderShareButton?(options: object): { show(): void; hide(): void }
}
let revision = 0
export function recorder(): (Recorder & { identity: object }) | undefined {
  const native = typeof wx !== 'undefined' ? wx.getGameRecorder?.() : undefined
  if (!native || native.isFrameSupported?.() === false) return
  return {
    identity: native,
    start(duration, done, fail) {
      const current = ++revision
      const stop: Listener = ({ duration: ms }) => {
        if (!ms) return fail(Error('Empty replay'))
        done({
          async share({ button, query }) {
            if (current !== revision) throw Error('Expired replay')
            if (!button || !wx.createGameRecorderShareButton) throw Error('Native replay button required')
            const control = wx.createGameRecorderShareButton({
              text: button.text ?? '分享回放',
              style: { left: button.left, top: button.top },
              share: { query, bgm: button.bgm ?? '', timeRange: [[0, Math.min(ms, 60000)]] },
            })
            control.show()
            return { status: 'button', hide: () => control.hide() }
          },
        })
      }
      const scope = createScope()
      try {
        scope.own(() => native.off('stop', stop))
        native.on('stop', stop)
        scope.own(() => native.off('error', fail))
        native.on('error', fail)
        scope.own(() => native.off('abort', fail))
        native.on('abort', fail)
        void Promise.resolve(native.start({ duration })).catch(fail)
        return scope.dispose
      } catch (e) {
        scope.dispose()
        throw e
      }
    },
    stop: () => native.stop(),
  }
}

/**
 * @summary 抖音录屏分享与微信回放按钮。
 * @keywords 录屏 回放 视频 分享
 * @support web unsupported 无宿主录屏
 * @support wechat native 回放按钮
 * @support douyin native 录屏分享
 * @limit 5–300 秒，同一时刻一个录制；未确认结束前同管理器 busy；播放按钮必须由宿主创建。
 * @example examples/release.ts
 * @verify 停止超时、分享结果、按钮隐藏、监听复用。
 */
import { recorder } from './driver'
import { createScope } from '../core/index'
export interface Replay {
  /** Native replay button on one host, a share request on the other. Hide the button on scene exit. */
  share(options: {
    title: string
    query?: string
    button?: { left: number; top: number; text?: string; bgm?: string }
  }): Promise<{ status: 'confirmed' | 'button'; hide: () => void }>
}
export interface Recorder {
  start(seconds: number, done: (clip: Replay) => void, fail: (error: unknown) => void): () => void
  stop(): void | Promise<unknown>
}
let active = false
// Native events have no request ID. A timeout can settle the caller while the
// same manager still owes its terminal event. Other managers remain usable.
const waiting = new WeakSet<object>()
/** Start on a user gesture. A second recording invalidates the previous native replay. */
export function recordGame(seconds = 30) {
  if (!Number.isInteger(seconds) || seconds < 5 || seconds > 300)
    throw RangeError('Recording must be 5..300 seconds')
  if (active) throw Error('busy')
  const host = recorder()
  if (!host) throw Error('unsupported')
  const { identity } = host
  if (waiting.has(identity)) throw Error('busy')
  const scope = createScope(),
    listeners = createScope()
  let stopping = false
  active = true
  let finish!: (clip?: Replay, error?: unknown) => void
  const done = new Promise<{ clip: Replay; error?: never } | { clip?: never; error: unknown }>((resolve) => {
    finish = (clip, error) => {
      if (scope.disposed) return
      scope.dispose()
      active = false
      resolve(clip ? { clip } : { error: error ?? Error('Recording failed') })
    }
  })
  function ended(clip?: Replay, error?: unknown) {
    if (listeners.disposed) return
    listeners.dispose()
    waiting.delete(identity)
    finish(clip, error)
  }
  function stop() {
    if (stopping || scope.disposed) return done
    stopping = true
    scope.after(5000, () => finish(undefined, Error('timeout')))
    try {
      void Promise.resolve(host!.stop()).catch((e) => finish(undefined, e))
    } catch (e) {
      finish(undefined, e)
    }
    return done
  }
  try {
    waiting.add(identity)
    listeners.own(
      host.start(
        seconds,
        (clip) => ended(clip),
        (e) => ended(undefined, e),
      ),
    )
    if (!scope.disposed) scope.after(seconds * 1000, stop)
  } catch (e) {
    ended(undefined, e)
  }
  return {
    done,
    stop,
    dispose() {
      void stop()
    },
  }
}

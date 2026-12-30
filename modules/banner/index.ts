/**
 * @summary Banner 展示/隐藏与销毁。
 * @keywords 横幅 广告
 * @support web unsupported 无横幅广告
 * @limit 需微信/抖音宿主；show 后销毁抛 disposed；错误回调可注销。
 * @example examples/release.ts
 * @verify 显隐、销毁、回调清理。
 */
import { create } from './driver'
import { optional } from '../bridge/index'
export interface Placement {
  left: number
  top: number
  width: number
}
export interface Banner {
  show(): Promise<unknown>
  hide(): void | Promise<unknown>
  destroy(): void
  onError?(fn: (e: unknown) => void): void
  offError?(fn: (e: unknown) => void): void
  onResize?(fn: (size: { width: number; height: number }) => void): void
  offResize?(fn: (size: { width: number; height: number }) => void): void
}
/** Supply logical pixels and a native template unit by default on WeChat. */
export function createBanner(
  id: string,
  style: Placement,
  options: {
    legacy?: boolean
    onError?: (error: unknown) => void
    onResize?: (size: { width: number; height: number }) => void
  } = {},
) {
  if (!id || ![style.left, style.top, style.width].every(Number.isFinite) || style.width <= 0)
    throw Error('Invalid banner')
  const host: Banner | undefined = create(id, style, !!options.legacy)
  if (!host) throw Error('unsupported')
  let disposed = false
  const error = (e: unknown) => {
    if (!disposed) options.onError?.(e)
  }
  const resize = (size: { width: number; height: number }) => {
    if (!disposed) options.onResize?.(size)
  }
  function dispose() {
    if (disposed) return
    disposed = true
    optional(() => host!.offError?.(error))
    optional(() => host!.offResize?.(resize))
    void Promise.resolve(host!.destroy()).catch(() => {})
  }
  try {
    host.onError?.(error)
    host.onResize?.(resize)
  } catch (e) {
    dispose()
    throw e
  }
  return {
    async show() {
      if (disposed) throw Error('disposed')
      await host.show()
      if (disposed) throw Error('disposed')
    },
    async hide() {
      if (!disposed) await host.hide()
    },
    dispose,
  }
}

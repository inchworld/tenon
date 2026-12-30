/**
 * @summary 广告驱动共用接口（供适配器和预览实现）。
 * @keywords 广告接口 video
 * @limit 模块本身不提供宿主实现；Video 完成判断只由 onClose 的 isEnded true 确认。
 * @example examples/release.ts
 * @verify 三端适配器注册与预览驱动类型一致。
 */
/** Shared by platform adapters and the build-time preview driver. */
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

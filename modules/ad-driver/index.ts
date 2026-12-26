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

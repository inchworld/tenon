/**
 * @summary 激励视频与插屏共享的全屏占用锁。
 * @keywords 广告 全屏 互斥
 * @limit 同一时刻仅一个持有者，释放幂等。
 * @example examples/release.ts
 * @verify 互斥 busy 与中断释放。
 */
/** Shared exclusion across interstitials and rewarded video. */
let owner: symbol | undefined
export function claimFullscreen() {
  if (owner) return
  const token = (owner = Symbol())
  return () => {
    if (owner === token) owner = undefined
  }
}

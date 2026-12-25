import type { AdDriver, Video } from './index'
declare const tt: { createRewardedVideoAd(o: { adUnitId: string }): Video }
// No event identity on older hosts. Never reuse the singleton across attempts.
let quarantined = false
export const driver: AdDriver = {
  supported: () => !quarantined && typeof tt !== 'undefined' && !!tt.createRewardedVideoAd,
  create: (adUnitId) => tt.createRewardedVideoAd({ adUnitId }),
  reset(video) {
    quarantined = true
    const task = video.destroy?.()
    if (task && typeof task.then === 'function')
      void task.then(
        () => {
          quarantined = false
        },
        () => {
          /* remain unavailable */
        },
      )
  },
}

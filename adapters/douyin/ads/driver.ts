import type { AdDriver, Video } from './index'
declare const tt: { createRewardedVideoAd(o: { adUnitId: string }): Video }
// Do not create another video until the host confirms singleton destruction.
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

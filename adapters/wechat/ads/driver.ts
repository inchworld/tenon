import type { AdDriver, Video } from './index'
declare const wx: { createRewardedVideoAd(o: { adUnitId: string; multiton: boolean }): Video }
const retired = new WeakSet<Video>()
export const driver: AdDriver = {
  supported: () => typeof wx !== 'undefined' && !!wx.createRewardedVideoAd,
  create(adUnitId) {
    const video = wx.createRewardedVideoAd({ adUnitId, multiton: true })
    return retired.has(video) ? undefined : video
  },
  reset(video) {
    retired.add(video)
    void Promise.resolve(video.destroy?.()).catch(() => {
      // A failed asynchronous destroy never makes this instance reusable.
    })
  },
}

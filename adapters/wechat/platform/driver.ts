declare const wx: Record<string, unknown>
export const driver = {
  target: 'wechat' as const,
  supports(feature: string) {
    if (typeof wx === 'undefined') return false
    if (feature === 'device')
      return typeof wx.getWindowInfo === 'function' || typeof wx.getSystemInfoSync === 'function'
    if (feature === 'cloud')
      return typeof (wx.cloud as { callFunction?: unknown } | undefined)?.callFunction === 'function'
    if (feature === 'banner')
      return typeof wx.createCustomAd === 'function' || typeof wx.createBannerAd === 'function'
    const keys: Record<string, string[]> = {
      login: ['login'],
      launch: ['getLaunchOptionsSync', 'onShow'],
      update: ['getUpdateManager'],
      analytics: ['reportEvent'],
      interstitial: ['createInterstitialAd'],
      rank: ['setUserCloudStorage', 'getOpenDataContext'],
      sidebar: [],
      recording: ['getGameRecorder', 'createGameRecorderShareButton'],
      vibrate: ['vibrateShort'],
      lifecycle: ['onShow', 'onHide', 'offShow', 'offHide'],
      storage: ['getStorageSync', 'setStorageSync', 'removeStorageSync'],
      share: ['shareAppMessage'],
      rewarded: ['createRewardedVideoAd'],
    }
    return !!keys[feature]?.length && keys[feature].every((key) => typeof wx[key] === 'function')
  },
}

declare const tt: Record<string, unknown>
export const driver = {
  target: 'douyin' as const,
  supports(feature: string) {
    if (typeof tt === 'undefined') return false
    if (feature === 'device') return typeof tt.getSystemInfoSync === 'function'
    if (feature === 'cloud') return typeof tt.createCloud === 'function'
    if (feature === 'banner') return typeof tt.createBannerAd === 'function'
    const keys: Record<string, string[]> = {
      login: ['login'],
      launch: ['getLaunchOptionsSync', 'onShow'],
      update: ['getUpdateManager'],
      analytics: ['reportAnalytics'],
      interstitial: ['createInterstitialAd'],
      rank: ['login', 'setImRankData', 'getImRankList'],
      sidebar: ['checkScene', 'navigateToScene'],
      recording: ['getGameRecorderManager', 'shareAppMessage'],
      vibrate: ['vibrateShort'],
      lifecycle: ['onShow', 'onHide', 'offShow', 'offHide'],
      storage: ['getStorageSync', 'setStorageSync', 'removeStorageSync'],
      share: ['shareAppMessage'],
      rewarded: ['createRewardedVideoAd'],
    }
    return !!keys[feature]?.length && keys[feature].every((key) => typeof tt[key] === 'function')
  },
}

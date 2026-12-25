declare const tt: Record<string, unknown>
export const driver = {
  target: 'douyin' as const,
  supports(feature: string) {
    if (typeof tt === 'undefined') return false
    const keys: Record<string, string[]> = {
      lifecycle: ['onShow', 'onHide', 'offShow', 'offHide'],
      storage: ['getStorageSync', 'setStorageSync', 'removeStorageSync'],
      share: ['shareAppMessage'],
      rewarded: ['createRewardedVideoAd'],
    }
    return keys[feature].every((key) => typeof tt[key] === 'function')
  },
}

declare const wx: Record<string, unknown>
export const driver = {
  target: 'wechat' as const,
  supports(feature: string) {
    if (typeof wx === 'undefined') return false
    const keys: Record<string, string[]> = {
      lifecycle: ['onShow', 'onHide', 'offShow', 'offHide'],
      storage: ['getStorageSync', 'setStorageSync', 'removeStorageSync'],
      share: ['shareAppMessage'],
      rewarded: ['createRewardedVideoAd'],
    }
    return keys[feature].every((key) => typeof wx[key] === 'function')
  },
}

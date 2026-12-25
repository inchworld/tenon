import type { Interstitial } from './index'
declare const wx: { createInterstitialAd?(options: { adUnitId: string }): Interstitial }
export const create = (adUnitId: string) =>
  typeof wx === 'undefined' ? undefined : wx.createInterstitialAd?.({ adUnitId })

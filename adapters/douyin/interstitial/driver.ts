import type { Interstitial } from './index'
declare const tt: { createInterstitialAd?(options: { adUnitId: string }): Interstitial }
export const create = (adUnitId: string) =>
  typeof tt === 'undefined' ? undefined : tt.createInterstitialAd?.({ adUnitId })

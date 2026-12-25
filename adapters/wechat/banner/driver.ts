import type { Banner, Placement } from './index'
declare const wx: {
  createCustomAd?(o: { adUnitId: string; adIntervals: number; style: Placement & { fixed: boolean } }): Banner
  createBannerAd?(o: { adUnitId: string; style: Placement }): Banner
}
export function create(adUnitId: string, style: Placement, legacy: boolean) {
  if (typeof wx === 'undefined') return
  if (!legacy && wx.createCustomAd)
    return wx.createCustomAd({ adUnitId, adIntervals: 60, style: { ...style, fixed: true } })
  return wx.createBannerAd?.({ adUnitId, style: { ...style } })
}

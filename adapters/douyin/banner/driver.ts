import type { Banner, Placement } from './index'
declare const tt: {
  createBannerAd?(o: { adUnitId: string; style: Placement }): Banner
}
export function create(adUnitId: string, style: Placement, legacy: boolean) {
  if (typeof tt === 'undefined') return

  return tt.createBannerAd?.({ adUnitId, style: { ...style } })
}

import { createAds, type AdsConfig, type RewardedAds, type RewardedResult } from '../modules/ads/index'

// Game configuration. Use 'disabled' to hide the button, or 'real' with a platform ID to go live.
export function setupBonus(config: AdsConfig, current: () => { eligible: boolean }, grant: () => void) {
  const ads = createAds(config, { showFirst: true })
  return {
    available: () => current().eligible && ads.isSupported('bonus'),
    click: rewardButton(ads, current, grant),
    dispose: ads.dispose,
  }
}

// Bind once. Keep the same round object until restart, and revoke eligibility on exit.
export function rewardButton(ads: RewardedAds, current: () => { eligible: boolean }, grant: () => void) {
  let pending = false
  return async (): Promise<RewardedResult['status']> => {
    if (pending) return 'busy'
    const round = current()
    if (!round.eligible) return 'unavailable'
    pending = true
    try {
      const result = await ads.showRewarded('bonus')
      if (result.status === 'completed' && round === current() && round.eligible) {
        round.eligible = false
        grant()
      }
      return result.status
    } finally {
      pending = false
    }
  }
}

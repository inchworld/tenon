import type { RewardedAds, RewardedResult } from '../modules/ads/index'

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

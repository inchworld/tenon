import type { RewardedAds } from '../modules/ads/index'

export function rewardButton(ads: RewardedAds, current: () => { eligible: boolean }, grant: () => void) {
  let generation = 0
  const consumed = new Set<string>()
  let pending = false
  return async () => {
    const round = current()
    if (pending || !round.eligible) return
    pending = true
    const attempt = ++generation
    try {
      const result = await ads.showRewarded('bonus')
      if (
        result.status === 'completed' &&
        attempt === generation &&
        round === current() &&
        round.eligible &&
        !consumed.has(result.requestId)
      ) {
        consumed.add(result.requestId)
        round.eligible = false
        grant()
      }
      return result.status
    } finally {
      pending = false
    }
  }
}

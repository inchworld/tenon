import { submit, show } from './driver'
/** Prefer a game-owned best score. Scores are never read back into the main domain. */
export function createFriendRank(key: string, title = '') {
  if (!/^[A-Za-z0-9_-]{1,64}$/.test(key)) throw Error('Invalid rank key')
  return {
    async submit(score: number) {
      if (!Number.isInteger(score) || score < 0 || score >= 2147483647) throw RangeError('Invalid rank score')
      await submit(key, score)
    },
    /** Returns when dispatched. Bind a SubContextView for the shared canvas. */
    show: () => show(key, title),
  }
}

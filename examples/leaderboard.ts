import { createFriendRank, maxRankScore } from '../modules/rank/index'

function validScore(score: number) {
  if (!Number.isSafeInteger(score) || score < 0) throw RangeError('Invalid best score')
  return score
}

// Keep one board per player and season. Persist local progress independently.
export function seasonBoard(key: string, savedBest: number) {
  const board = createFriendRank(key, '赛季最高分')
  let best = validScore(savedBest)
  return {
    async finish(score: number) {
      best = Math.max(best, validScore(score))
      // A failed submission stays eligible for retry even on a lower-scoring round.
      return board.submitBest(Math.min(best, maxRankScore))
    },
    open: (list: 'friend' | 'all' = 'friend') => board.show(list),
    // Douyin can cancel a pending open, but the host controls an already visible list.
    close: board.hide,
  }
}

import { createStorage } from '../modules/storage/index'

interface Score {
  best: number
}

function upgrade(value: unknown): Score {
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < 0)
    throw Error('Invalid previous best score')
  return { best: value }
}

// Version 1 stored a number. The older, unversioned key held a JSON number.
// Read to merge progress. Direct writes validate the previous format before replacing it.
export function scoreSlot(gameId: string, oldKey: string) {
  return createStorage(gameId).slot<Score>('score', {
    version: 2,
    valid(value): value is Score {
      const best = (value as Score | null)?.best
      return typeof best === 'number' && Number.isSafeInteger(best) && best >= 0
    },
    migrate: { 1: upgrade },
    legacy: { key: oldKey, decode: (raw) => upgrade(JSON.parse(raw)) },
  })
}

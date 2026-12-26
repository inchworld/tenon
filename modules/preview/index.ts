import type { AdDriver } from '../ads/index'
export type Outcome = 'completed' | 'cancelled' | 'unavailable'
export function previewAd(_outcome: Outcome): AdDriver | undefined {
  return undefined
}

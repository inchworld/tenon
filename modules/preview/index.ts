import type { AdDriver } from '../ads/index'
export type Outcome = 'completed' | 'cancelled' | 'unavailable' | 'noFill'
export function previewAd(_outcome: Outcome): AdDriver | undefined {
  return undefined
}

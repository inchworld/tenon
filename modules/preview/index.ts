import type { AdDriver } from '../ad-driver/index'
export type Outcome = 'completed' | 'cancelled' | 'unavailable' | 'noFill'
export function previewAd(_outcome: Outcome): AdDriver | undefined {
  return undefined
}

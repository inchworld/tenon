declare const tt: { setPreferredFramesPerSecond?(rate: number): void }
export function prefer(rate: number) {
  if (typeof tt === 'undefined' || !tt.setPreferredFramesPerSecond) return false
  tt.setPreferredFramesPerSecond(rate)
  return true
}

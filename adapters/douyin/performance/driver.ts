declare const tt: { setPreferredFramesPerSecond?(rate: number): void }
export function prefer(rate: number) {
  if (typeof tt !== 'undefined') tt.setPreferredFramesPerSecond?.(rate)
}

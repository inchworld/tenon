declare const wx: { setPreferredFramesPerSecond?(rate: number): void }
export function prefer(rate: number) {
  if (typeof wx !== 'undefined') wx.setPreferredFramesPerSecond?.(rate)
}

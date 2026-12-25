export const driver = {
  target: 'web' as const,
  supports(feature: string) {
    try {
      if (feature === 'launch' || feature === 'device') return typeof window !== 'undefined'
      if (feature === 'vibrate') return typeof navigator !== 'undefined' && !!navigator.vibrate
      if (feature === 'storage') return !!globalThis.localStorage
      if (feature === 'share') return typeof navigator !== 'undefined' && !!navigator.share
      return feature === 'lifecycle' && typeof document !== 'undefined'
    } catch {
      return false
    }
  },
}

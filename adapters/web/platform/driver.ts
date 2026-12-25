export const driver = {
  target: 'web' as const,
  supports(feature: string) {
    try {
      if (feature === 'storage') return !!globalThis.localStorage
      if (feature === 'share') return typeof navigator !== 'undefined' && !!navigator.share
      return feature === 'lifecycle' && typeof document !== 'undefined'
    } catch {
      return false
    }
  },
}

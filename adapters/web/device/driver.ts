import type { DeviceInfo, Pulse } from './index'
let probe: HTMLDivElement | undefined
export function info(): DeviceInfo {
  if (typeof window === 'undefined') return {}
  const { innerWidth: w, innerHeight: h, devicePixelRatio: pixelRatio } = window
  const result: DeviceInfo = { windowWidth: w, windowHeight: h, pixelRatio, platform: 'web' }
  if (typeof document === 'undefined' || !document.body) return result
  if (!probe) {
    probe = document.createElement('div')
    probe.style.cssText =
      'position:fixed;visibility:hidden;pointer-events:none;padding:env(safe-area-inset-top) env(safe-area-inset-right) env(safe-area-inset-bottom) env(safe-area-inset-left)'
  }
  if (probe.parentNode !== document.body) document.body.appendChild(probe)
  const style = window.getComputedStyle(probe)
  result.safeArea = {
    left: parseFloat(style.paddingLeft) || 0,
    right: w - (parseFloat(style.paddingRight) || 0),
    top: parseFloat(style.paddingTop) || 0,
    bottom: h - (parseFloat(style.paddingBottom) || 0),
  }
  return result
}
export function resize(fn: () => void) {
  const target = typeof window !== 'undefined' ? (window.visualViewport ?? window) : undefined
  target?.addEventListener('resize', fn)
  return () => target?.removeEventListener('resize', fn)
}
export async function pulse(type: Pulse | 'long') {
  return (
    typeof navigator !== 'undefined' &&
    !!navigator.vibrate?.({ light: 9, medium: 18, heavy: 32, long: 400 }[type])
  )
}

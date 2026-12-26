import { info, pulse, resize } from './driver'
export type Pulse = 'light' | 'medium' | 'heavy'
export interface DeviceInfo {
  windowWidth?: number
  windowHeight?: number
  screenWidth?: number
  screenHeight?: number
  safeArea?: { left: number; right: number; top: number; bottom: number }
  capsuleBottom?: number
  pixelRatio?: number
  platform?: string
  system?: string
  model?: string
}
export const deviceInfo: () => DeviceInfo = info
export const onWindowResize: (change: () => void) => () => void = resize
export async function vibrate(type: Pulse | 'long' = 'light') {
  try {
    return await pulse(type)
  } catch {
    return false
  }
}

/** A single limiter for all UI and gameplay vibrations. */
export function createHaptics(intervalMs = 85, now = Date.now) {
  if (!Number.isFinite(intervalMs) || intervalMs < 0) throw RangeError('Invalid pulse interval')
  let last = -Infinity
  return (type: Pulse | 'long' = 'light') => {
    const time = now()
    if (time >= last && time - last < intervalMs) return Promise.resolve(false)
    last = time
    return vibrate(type)
  }
}

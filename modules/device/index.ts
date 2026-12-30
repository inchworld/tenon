/**
 * @summary 设备信息、窗口变化、振动与节流。
 * @keywords 设备 震动 振动
 * @support web conditional 振动取决于浏览器 API
 * @limit 宿主缺失时可用的信息返回空或默认；振动失败返回 false。
 * @example examples/release.ts
 * @verify resize 解绑、振动节流。
 */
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

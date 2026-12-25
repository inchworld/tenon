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

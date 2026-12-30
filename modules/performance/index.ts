/**
 * @summary 帧率降档、交互恢复与宿主帧率设置。
 * @keywords 性能 帧率 降档 省电 FPS
 * @support web conditional 只设引擎帧率
 * @limit FrameRate 仅在持续过载后降到 30 帧；交互期间恢复 60；applyFrameRate 跳同档，force 重新通知。
 * @example examples/release.ts
 * @verify 降档、交互恢复、资源回收。
 */
import { game } from 'cc'
import { prefer } from './driver'
let preferred: number | undefined
/** Force a refresh when returning to the foreground. */
export function applyFrameRate(rate: 30 | 60, force = false) {
  if (game.frameRate !== rate) game.frameRate = rate
  else if (!force && rate === preferred) return
  try {
    preferred = prefer(rate) ? rate : undefined
  } catch {
    preferred = undefined
  }
}
export const frameRateModes = ['eco', 'auto', 'smooth'] as const
export type FrameRateMode = (typeof frameRateModes)[number]

// Use actual foreground performance across all screens.
// Only a sustained inability to render near 30 Hz warrants a frame cap.
export class FrameRate {
  private mode: FrameRateMode = 'auto'
  private tail = 0
  private effectsTimer = 0
  private limitTimer = 0
  private freshInput = false
  private samples = 0
  private slow = 0
  private verySlow = 0
  private overloadedWindows = 0
  private healthyWindows = 0
  private warming = true
  private target: 30 | 60 = 60

  get reducedEffects(): boolean {
    return this.mode === 'eco' || this.effectsTimer > 0
  }

  private resetSamples() {
    this.samples = this.slow = this.verySlow = 0
    this.overloadedWindows = this.healthyWindows = 0
    this.warming = true
  }

  resume(mode: FrameRateMode = this.mode): 30 | 60 {
    this.mode = mode
    this.tail = this.limitTimer = this.effectsTimer = 0
    this.freshInput = false
    this.resetSamples()
    this.target = mode === 'eco' ? 30 : 60
    return this.target
  }

  // The next update's dt may include time before the touch was released.
  interact(): 30 | 60 {
    if (this.mode !== 'auto') return this.target
    this.tail = 1.5
    this.freshInput = true
    if (this.target === 30) this.resetSamples()
    this.target = 60
    return this.target
  }

  private sample(dt: number) {
    if (dt > 0.025) this.slow++
    if (dt > 0.03) this.verySlow++
    if (++this.samples < 12) return
    if (this.slow >= 8) this.effectsTimer = 15
    this.samples = 0
    if (this.mode === 'auto') this.updateLimit()
    this.slow = this.verySlow = 0
  }

  private updateLimit() {
    this.overloadedWindows = this.verySlow >= 8 ? this.overloadedWindows + 1 : 0
    this.healthyWindows = this.slow <= 2 ? this.healthyWindows + 1 : 0
    if (this.overloadedWindows >= 6) this.limitTimer = 15
    // A smooth drag can end the fallback early, before the release tail expires.
    if (this.healthyWindows >= 3) this.limitTimer = 0
  }

  step(dt: number, holding: boolean): 30 | 60 {
    if (this.mode === 'eco') return 30
    const elapsed = Math.min(0.25, Math.max(0, dt || 0))
    this.limitTimer = Math.max(0, this.limitTimer - elapsed)
    // Neither capped frames nor the first tick after a switch reflect capacity.
    if (this.target === 60) {
      this.effectsTimer = Math.max(0, this.effectsTimer - elapsed)
      if (!this.warming && dt > 0 && dt < 0.25) this.sample(dt)
      this.warming = false
    }
    if (!holding && !this.freshInput) this.tail = Math.max(0, this.tail - elapsed)
    this.freshInput = false
    const next = holding || this.tail > 0 || !this.limitTimer ? 60 : 30
    if (this.target !== next) this.resetSamples()
    this.target = next
    return next
  }
}

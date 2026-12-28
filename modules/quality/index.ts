import { watch } from './driver'
export type QualityTier = 'low' | 'medium' | 'high'
export interface QualityBudget {
  concurrency: number
  effects: number
  pages: number
  poolScale: number
}
const tiers: QualityTier[] = ['low', 'medium', 'high']
const defaults: Record<QualityTier, QualityBudget> = {
  low: { concurrency: 1, effects: 0.4, pages: 1, poolScale: 0.25 },
  medium: { concurrency: 2, effects: 0.75, pages: 2, poolScale: 0.5 },
  high: { concurrency: 4, effects: 1, pages: 4, poolScale: 1 },
}
/** One sample per foreground window. Leave the frame cap to FrameRate. */
export function createQuality(
  options: {
    initial?: QualityTier
    startupMs?: number
    memoryMB?: number
    budgets?: Partial<Record<QualityTier, Partial<QualityBudget>>>
    onChange?: (tier: QualityTier, budget: Readonly<QualityBudget>) => void
  } = {},
) {
  const budgets = tiers.map((tier) => {
    const b = { ...defaults[tier], ...options.budgets?.[tier] }
    if (
      !Number.isSafeInteger(b.concurrency) ||
      b.concurrency < 1 ||
      !Number.isSafeInteger(b.pages) ||
      b.pages < 0 ||
      !(b.effects >= 0 && b.effects <= 1 && b.poolScale >= 0 && b.poolScale <= 1)
    )
      throw Error('Invalid quality budget')
    return Object.freeze(b)
  })
  const memory = options.memoryMB ?? 0,
    startup = options.startupMs ?? 0
  const initial =
    options.initial ??
    ((memory > 0 && memory <= 2048) || startup >= 5000
      ? 'low'
      : memory >= 6144 && startup > 0 && startup <= 2000
        ? 'high'
        : 'medium')
  let level = tiers.indexOf(initial),
    slow = 0,
    fast = 0,
    disposed = false
  if (level < 0) throw Error('Invalid quality tier')
  function set(next: number) {
    slow = fast = 0
    if (disposed || level === next) return
    level = next
    options.onChange?.(tiers[level], budgets[level])
  }
  function pressure() {
    set(0)
  }
  const off = watch(pressure)
  return {
    get tier() {
      return tiers[level]
    },
    get budget() {
      return budgets[level]
    },
    pressure,
    sample(stats: { count: number; p95: number; fps: number }, target: 30 | 60 = 60) {
      if (
        disposed ||
        stats.count < 12 ||
        !Number.isFinite(stats.fps) ||
        !Number.isFinite(stats.p95) ||
        stats.fps <= 0
      )
        return
      const ratio = stats.fps / target,
        cost = (stats.p95 * target) / 1000
      slow = ratio < 0.8 || cost > 1.75 ? slow + 1 : 0
      fast = ratio >= 0.95 && cost <= 1.25 ? fast + 1 : 0
      if (slow >= 2) set(Math.max(0, level - 1))
      else if (fast >= 5) set(Math.min(2, level + 1))
    },
    dispose() {
      if (!disposed) {
        disposed = true
        off()
      }
    },
  }
}

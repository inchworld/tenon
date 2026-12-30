/**
 * @summary 按模块/错误码聚合诊断，限速上报。
 * @keywords 日志 诊断 错误
 * @limit 只接受固定标识（页面/档位/版本），禁止玩家信息；默认 32 类、每分钟最多 10 次；不会自动联网。
 * @example examples/runtime.ts
 * @verify 聚合、限速、上下文白名单、report 异常隔离。
 */
export interface Diagnostic {
  readonly module: string
  readonly code: string
  readonly count: number
  readonly time: number
  readonly page?: string
  readonly tier?: string
  readonly version?: string
}
/** Accept identifiers only. Never capture exception bodies, stacks, URLs or arbitrary attributes. */
export function createDiagnostics(
  options: {
    capacity?: number
    intervalMs?: number
    maxReports?: number
    now?: () => number
    context?: () => Partial<Pick<Diagnostic, 'page' | 'tier' | 'version'>>
    report?: (event: Diagnostic) => void
  } = {},
) {
  const { capacity = 32, intervalMs = 60000, maxReports = 10, now = Date.now } = options
  if (![capacity, intervalMs, maxReports].every((n) => Number.isSafeInteger(n) && n > 0))
    throw Error('Invalid diagnostic limits')
  const history = new Map<string, Diagnostic>()
  const token = (s: unknown) => (typeof s === 'string' && /^[\w.-]{1,48}$/.test(s) ? s : undefined)
  let start = -Infinity,
    reports = 0
  function record(module: string, code: string) {
    if (!token(module) || !token(code)) return false
    const time = now()
    if (!Number.isFinite(time)) return false
    if (time < start || time - start >= intervalMs) {
      start = time
      reports = 0
    }
    let context: ReturnType<NonNullable<typeof options.context>> = {}
    try {
      const c = options.context?.()
      context = { page: token(c?.page), tier: token(c?.tier), version: token(c?.version) }
    } catch {}
    const key = module + '/' + code
    const old = history.get(key)
    const item = Object.freeze({ ...context, module, code, time, count: (old?.count ?? 0) + 1 })
    history.delete(key)
    history.set(key, item)
    if (history.size > capacity) history.delete(history.keys().next().value!)
    if ((old && old.time >= start && old.time <= time) || reports >= maxReports || !options.report)
      return false
    reports++
    try {
      void Promise.resolve(options.report(item)).catch(() => {})
      return true
    } catch {
      return false
    }
  }
  return {
    record,
    read: () => Array.from(history.values()),
    clear() {
      history.clear()
    },
  }
}

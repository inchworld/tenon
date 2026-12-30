/**
 * @summary 事件上报与公共字段映射。
 * @keywords 埋点 统计 上报
 * @support web unsupported 默认驱动不派发事件，可注入 send
 * @limit 需先获得授权；只接受预注册事件名；失败不中断游戏。
 * @example examples/release.ts
 * @verify 开关、事件映射、字段校验、异常隔离。
 */
import { send } from './driver'
function valid(name: string, fields: Fields) {
  return (
    !!name.trim() &&
    Object.entries(fields).every(
      ([k, v]) =>
        !!k.trim() &&
        k !== '__proto__' &&
        (typeof v === 'string' || typeof v === 'boolean' || Number.isFinite(v)),
    )
  )
}
/** True means dispatched. Use only pre-registered events after consent. */
export function reportEvent(name: string, fields: Fields = {}) {
  if (!valid(name, fields)) return false
  try {
    return send(name, fields)
  } catch {
    return false
  }
}

export type Fields = Readonly<Record<string, string | number | boolean>>
export function createAnalytics(
  options: {
    enabled?: boolean
    common?: Fields
    /** Map to names registered on this target. Omitted events are disabled when supplied. */
    events?: Readonly<Record<string, string>>
    send?: (name: string, fields: Fields) => boolean
    onError?: (event: string) => void
  } = {},
) {
  return {
    track(event: string, data: Fields = {}) {
      if (options.enabled === false) return false
      const name = options.events
        ? Object.prototype.hasOwnProperty.call(options.events, event) && options.events[event]
        : event
      if (!name) return false
      const fields = { ...options.common, ...data }
      try {
        if (valid(name, fields) && (options.send ?? send)(name, fields)) return true
      } catch {
        /* Reporter failures should never interrupt gameplay. */
      }
      try {
        options.onError?.(event)
      } catch {}
      return false
    },
  }
}

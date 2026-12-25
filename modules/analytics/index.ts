import { send } from './driver'
/** True means dispatched. Use only pre-registered events after consent. */
export function reportEvent(name: string, fields: Readonly<Record<string, string | number>> = {}) {
  if (!name.trim() || Object.values(fields).some((v) => typeof v !== 'string' && !Number.isFinite(v)))
    return false
  try {
    return send(name, fields)
  } catch {
    return false
  }
}

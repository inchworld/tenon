import { read, listen } from './driver'
import { optional } from '../bridge/index'
export interface Entry {
  scene?: string | number
  query?: Readonly<Record<string, string>>
  shareTicket?: string
  referrerInfo?: { appId?: string; extraData?: unknown }
  launch_from?: string
  location?: string
}
const copy = (entry?: Entry): Entry => ({ ...entry, query: { ...entry?.query } })
export const launchOptions = () => copy(optional(() => read(true)))
let last: Entry | undefined
const subscribers = new Set<(value: Entry) => void>()
/** Keep a single application listener so a later scene sees the most recent entry. */
export function currentEntry() {
  if (!last) {
    last = copy(optional(() => read(false)))
    let active = true
    try {
      listen((entry) => {
        if (!active) return
        const snapshot = (last = copy(entry))
        for (const fn of Array.from(subscribers)) if (subscribers.has(fn)) fn(snapshot)
      })
    } catch (error) {
      active = false
      last = undefined
      throw error
    }
  }
  return copy(last)
}
export function onEntry(callback: (entry: Entry) => void) {
  callback(currentEntry())
  const subscription = (value: Entry) => callback(copy(value))
  subscribers.add(subscription)
  return () => {
    subscribers.delete(subscription)
  }
}

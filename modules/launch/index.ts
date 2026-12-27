import { read, listen } from './driver'
import { observers, optional } from '../bridge/index'
export interface Entry {
  scene?: string | number
  query?: Readonly<Record<string, string>>
  shareTicket?: string
  referrerInfo?: { appId?: string; extraData?: unknown }
  launch_from?: string
  location?: string
}
const copy = (entry?: Entry): Entry => ({
  ...entry,
  query: { ...entry?.query },
  ...(entry?.referrerInfo ? { referrerInfo: { ...entry.referrerInfo } } : {}),
})
export const launchOptions = () => copy(optional(() => read(true)))
let last: Entry | undefined
const subscribers = observers<Entry>()
/** Keep a single application listener so a later scene sees the most recent entry. */
export function currentEntry() {
  if (!last) {
    last = copy(optional(() => read(false)))
    let active = true
    try {
      listen((entry) => {
        if (!active) return
        last = copy(entry)
        subscribers.publish(last)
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
  return subscribers.subscribe((value) => callback(copy(value)), currentEntry())
}

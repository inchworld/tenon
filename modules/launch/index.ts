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
    listen((entry) => {
      last = copy(entry)
      for (const subscriber of Array.from(subscribers)) subscriber(copy(last))
    })
  }
  return copy(last)
}
export function onEntry(callback: (entry: Entry) => void) {
  callback(currentEntry())
  subscribers.add(callback)
  return () => {
    subscribers.delete(callback)
  }
}

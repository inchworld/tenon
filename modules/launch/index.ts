/**
 * @summary 启动参数与热启动入口订阅。
 * @keywords 启动 参数 来源
 * @limit 只暴露可序列化 Entry 副本；应只注册一个应用级监听；抖音 early.js 可在场景前捕获入口。
 * @example examples/release.ts
 * @verify 冷/热启动、query 复制、onEntry 去重。
 */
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

import { invoke, type Callbacks } from '../bridge/index'
declare const wx: {
  authorize?(o: { scope: string } & Callbacks<void>): void
  setUserCloudStorage?(o: { KVDataList: { key: string; value: string }[] } & Callbacks<void>): void
  getOpenDataContext?(): { postMessage(data: object): void }
}
export function submit(key: string, score: number) {
  const value = JSON.stringify({ wxgame: { score, update_time: Math.floor(Date.now() / 1000) } })
  return invoke<void>(
    typeof wx !== 'undefined' && wx.setUserCloudStorage
      ? (cb) => wx.setUserCloudStorage!({ ...cb, KVDataList: [{ key, value }] })
      : undefined,
  )
}
import type { RankOptions } from './index'
export async function show(key: string, title: string, options: RankOptions, active: () => boolean) {
  if (options.relation && options.relation !== 'friend') throw Error('unsupported')
  if (typeof wx === 'undefined' || !wx.getOpenDataContext) throw Error('unsupported')
  if (wx.authorize) {
    try {
      await invoke<void>((cb) => wx.authorize!({ ...cb, scope: 'scope.WxFriendInteraction' }), 60000)
    } catch (error) {
      const reason = (error as { errMsg?: string })?.errMsg ?? String(error)
      if (/deny|denied|reject|cancel/i.test(reason)) throw Error('denied')
      throw error
    }
  }
  if (active())
    wx.getOpenDataContext().postMessage({
      type: 'tenon-rank',
      key,
      title,
      pageSize: options.pageSize,
      suffix: options.suffix,
    })
}
export function control(key: string, delta: number) {
  if (typeof wx === 'undefined' || !wx.getOpenDataContext) return false
  wx.getOpenDataContext().postMessage({ type: 'tenon-rank', key, action: delta ? 'page' : 'hide', delta })
  return true
}

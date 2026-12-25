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
export async function show(key: string, title: string) {
  if (typeof wx === 'undefined' || !wx.getOpenDataContext) throw Error('unsupported')
  if (wx.authorize)
    await invoke<void>((cb) => wx.authorize!({ ...cb, scope: 'scope.WxFriendInteraction' }), 60000)
  wx.getOpenDataContext().postMessage({ type: 'tenon-rank', key, title })
}

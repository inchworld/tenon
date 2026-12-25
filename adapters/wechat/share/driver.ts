import type { Sender } from './index'
declare const wx: { shareAppMessage(data: { title: string; query?: string; imageUrl?: string }): void }
export const send: Sender = ({ title, query, imageUrl }, done) => {
  if (typeof wx === 'undefined' || !wx.shareAppMessage) return done('unsupported')
  wx.shareAppMessage({ title, query, imageUrl })
  done('requested')
}

import type { Sender } from './index'
declare const tt: {
  shareAppMessage(data: {
    title: string
    query?: string
    imageUrl?: string
    success(): void
    cancel(): void
    fail(e?: { errMsg?: string }): void
  }): void
}
export const send: Sender = ({ title, query, imageUrl }, done) => {
  if (typeof tt === 'undefined' || !tt.shareAppMessage) return done('unsupported')
  tt.shareAppMessage({
    title,
    query,
    imageUrl,
    success: () => done('confirmed'),
    cancel: () => done('cancelled'),
    fail: (e) => done(/cancel/i.test(e?.errMsg ?? '') ? 'cancelled' : 'error'),
  })
}

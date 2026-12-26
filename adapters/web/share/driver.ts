import type { Sender } from './index'
export const send: Sender = ({ title, url, invite }, done) => {
  if (invite || typeof navigator === 'undefined' || !navigator.share) return done('unsupported')
  void navigator.share({ title, url }).then(
    () => done('confirmed'),
    (e) => done(e?.name === 'AbortError' ? 'cancelled' : 'error'),
  )
}

export function menu(_card: () => import('./index').ShareContent, _timeline: boolean, _fail: () => void) {
  return undefined
}

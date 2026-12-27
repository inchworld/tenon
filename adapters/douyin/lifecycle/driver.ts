type Listen = (callback: () => void) => void
declare const tt: { onShow: Listen; offShow: Listen; onHide: Listen; offHide: Listen }
export function subscribe(fn: (shown: boolean) => void, own: Listen) {
  const show = () => fn(true)
  const hide = () => fn(false)
  own(() => tt.offShow(show))
  tt.onShow(show)
  own(() => tt.offHide(hide))
  tt.onHide(hide)
}

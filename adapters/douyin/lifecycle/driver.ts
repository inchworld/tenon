type Listen = (callback: () => void) => void
declare const tt: { onShow: Listen; offShow: Listen; onHide: Listen; offHide: Listen }
export function subscribe(fn: (shown: boolean) => void) {
  const show = () => fn(true)
  const hide = () => fn(false)
  show()
  tt.onShow(show)
  tt.onHide(hide)
  return () => {
    tt.offShow(show)
    tt.offHide(hide)
  }
}

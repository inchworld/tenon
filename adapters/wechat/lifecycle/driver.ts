type Listen = (callback: () => void) => void
declare const wx: { onShow: Listen; offShow: Listen; onHide: Listen; offHide: Listen }
export function subscribe(fn: (shown: boolean) => void, own: Listen) {
  const show = () => fn(true)
  const hide = () => fn(false)
  own(() => wx.offShow(show))
  wx.onShow(show)
  own(() => wx.offHide(hide))
  wx.onHide(hide)
}

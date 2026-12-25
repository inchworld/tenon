type Listen = (callback: () => void) => void
declare const wx: { onShow: Listen; offShow: Listen; onHide: Listen; offHide: Listen }
export function subscribe(fn: (shown: boolean) => void) {
  const show = () => fn(true)
  const hide = () => fn(false)
  show()
  wx.onShow(show)
  wx.onHide(hide)
  return () => {
    wx.offShow(show)
    wx.offHide(hide)
  }
}

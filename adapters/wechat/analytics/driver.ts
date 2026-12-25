declare const wx: { reportEvent(name: string, fields: object): void }
export function send(name: string, fields: object) {
  wx.reportEvent(name, fields)
  return true
}

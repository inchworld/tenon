declare const tt: { reportAnalytics(name: string, fields: object): void }
export function send(name: string, fields: object) {
  tt.reportAnalytics(name, fields)
  return true
}

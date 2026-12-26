import { invoke, optional, type Callbacks } from '../bridge/index'
import type { RankOptions } from './index'
declare const tt: {
  getSystemInfoSync?(): { SDKVersion?: string }
  login?(o: { force: boolean } & Callbacks<void>): void
  setImRankData?(o: { zoneId: string; dataType: number; value: string } & Callbacks<void>): void
  getImRankList?(
    o: {
      zoneId: string
      dataType: number
      rankType: string
      relationType: string
      rankTitle: string
      suffix?: string
    } & Callbacks<void>,
  ): void
}
function checkZone() {
  const version = optional(() => tt.getSystemInfoSync?.().SDKVersion)
  if (!version) return
  const [major, minor] = version.split('.').map(Number)
  if (major < 3 || (major === 3 && minor < 5)) throw Error('Rank zones require SDK 3.5.0')
}
export async function submit(zoneId: string, score: number) {
  checkZone()
  return invoke<void>(
    typeof tt !== 'undefined' && tt.setImRankData
      ? (cb) => tt.setImRankData!({ ...cb, zoneId, dataType: 0, value: String(score) })
      : undefined,
  )
}
export async function show(zoneId: string, rankTitle: string, options: RankOptions, active: () => boolean) {
  checkZone()
  if (typeof tt === 'undefined' || !tt.login || !tt.getImRankList) throw Error('unsupported')
  await invoke<void>((cb) => tt.login!({ ...cb, force: false }), 60000)
  if (!active()) return
  return invoke<void>(
    (cb) =>
      tt.getImRankList!({
        ...cb,
        zoneId,
        dataType: 0,
        rankType: 'all',
        relationType: options.relation ?? 'friend',
        rankTitle,
        suffix: options.suffix,
      }),
    60000,
  )
}
export function control(_key: string, _delta: number) {
  return false
}

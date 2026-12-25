import { invoke, type Callbacks } from '../bridge/index'
declare const tt: {
  setImRankData?(o: { zoneId: string; dataType: number; value: string } & Callbacks<void>): void
  getImRankList?(
    o: {
      zoneId: string
      dataType: number
      rankType: string
      relationType: string
      rankTitle: string
    } & Callbacks<void>,
  ): void
}
export function submit(zoneId: string, score: number) {
  return invoke<void>(
    typeof tt !== 'undefined' && tt.setImRankData
      ? (cb) => tt.setImRankData!({ ...cb, zoneId, dataType: 0, value: String(score) })
      : undefined,
  )
}
export function show(zoneId: string, rankTitle: string) {
  return invoke<void>(
    typeof tt !== 'undefined' && tt.getImRankList
      ? (cb) =>
          tt.getImRankList!({
            ...cb,
            zoneId,
            dataType: 0,
            rankType: 'all',
            relationType: 'friend',
            rankTitle,
          })
      : undefined,
    60000,
  )
}

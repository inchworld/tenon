import type { RankOptions } from './index'
export async function submit(_key: string, _score: number) {
  throw Error('unsupported')
}
export async function show(_key: string, _title: string, _options: RankOptions, _active: () => boolean) {
  throw Error('unsupported')
}
export function control(_key: string, _delta: number) {
  return false
}

import type { CloudConfig, Transport, SaveRequest } from './index'
import { invoke, type Callbacks } from '../bridge/index'
declare const wx: {
  cloud?: {
    init(config: { env: string }): void
    callFunction(
      options: { name: string; config: { env: string }; data: SaveRequest } & Callbacks<{ result: unknown }>,
    ): void
  }
}
let initialized = false
export function connect({ env, service }: CloudConfig): Transport {
  return async (data) => {
    const cloud = typeof wx !== 'undefined' && wx.cloud
    if (!cloud) throw Error('unsupported')
    if (!initialized) {
      cloud.init({ env })
      initialized = true
    }
    const res = await invoke<{ result: unknown }>((cb) =>
      cloud.callFunction({ ...cb, name: service, config: { env }, data }),
    )
    return res.result
  }
}

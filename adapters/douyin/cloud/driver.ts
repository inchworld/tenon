import type { CloudConfig, Transport, SaveRequest } from './index'
import { invoke, type Callbacks } from '../bridge/index'
type Response = { statusCode: number; data: unknown }
interface Cloud {
  callContainer(
    o: { path: string; init: { method: string; header: object; body: SaveRequest } } & Callbacks<Response>,
  ): void
}
declare const tt: { createCloud?(o: { envID: string; serviceID: string }): Cloud }
export function connect({ env, service, path = '/save' }: CloudConfig): Transport {
  let cloud: Cloud | undefined
  return async (body) => {
    if (typeof tt === 'undefined' || !tt.createCloud) throw Error('unsupported')
    cloud ??= tt.createCloud({ envID: env, serviceID: service })
    const res = await invoke<Response>((cb) =>
      cloud!.callContainer({
        ...cb,
        path,
        init: { method: 'POST', header: { 'content-type': 'application/json' }, body },
      }),
    )
    if (res.statusCode === 409) return { conflict: true }
    if (res.statusCode < 200 || res.statusCode >= 300) throw Error('Cloud HTTP ' + res.statusCode)
    return res.data
  }
}

import type { CloudConfig, Transport, SaveRequest, DatabaseConfig, Documents, Document } from './index'
import { invoke, type Callbacks } from '../bridge/index'
type Response = { statusCode: number; data: unknown }
interface Cloud {
  database?(): Promise<{
    collection(name: string): {
      where(filter: object): {
        limit(count: number): { get(): Promise<{ data: unknown[] }> }
        update(data: Document): Promise<{ updated: number }>
      }
      add(data: Document): Promise<{ id: string }>
    }
  }>
  callContainer(
    o: { path: string; init: { method: string; header: object; body: SaveRequest } } & Callbacks<Response>,
  ): void
}
declare const tt: { createCloud?(o: { envID: string; serviceID?: string }): Cloud }
/** Configure the collection as creator-only. The SDK supplies the owner. */
export function database({ env, collection }: DatabaseConfig): Documents {
  let cloud: Cloud | undefined
  async function table() {
    if (typeof tt === 'undefined' || !tt.createCloud) throw Error('unsupported')
    cloud ??= tt.createCloud({ envID: env })
    if (!cloud.database) throw Error('unsupported')
    return (await cloud.database()).collection(collection)
  }
  return {
    async find(slot) {
      return (await (await table()).where({ slot }).limit(2).get()).data
    },
    async add(data) {
      return (await (await table()).add(data)).id
    },
    async update(_id, revision, data) {
      return (await (await table()).where({ _id, slot: data.slot, revision }).update(data)).updated
    },
  }
}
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

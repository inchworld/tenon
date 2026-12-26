import type { CloudConfig, Transport, SaveRequest, DatabaseConfig, Documents, Document } from './index'
import { invoke, type Callbacks } from '../bridge/index'
declare const wx: {
  cloud?: {
    init(config: { env: string }): void
    database?(options: { env: string }): {
      collection(name: string): {
        where(filter: object): {
          limit(count: number): { get(): Promise<{ data: unknown[] }> }
          update(options: { data: Document }): Promise<{ stats: { updated: number } }>
        }
        add(options: { data: Document }): Promise<{ _id: string }>
      }
    }
    callFunction(
      options: { name: string; config: { env: string }; data: SaveRequest } & Callbacks<{ result: unknown }>,
    ): void
  }
}
let initialized = false
function instance(env: string) {
  const cloud = typeof wx !== 'undefined' && wx.cloud
  if (!cloud) throw Error('unsupported')
  if (!initialized) {
    cloud.init({ env })
    initialized = true
  }
  return cloud
}
export function database({ env, collection }: DatabaseConfig): Documents {
  function table() {
    const cloud = instance(env)
    if (!cloud.database) throw Error('unsupported')
    return cloud.database({ env }).collection(collection)
  }
  // CloudBase substitutes the current user's identity in query conditions.
  const owner = (slot: string) => ({ slot, _openid: '{openid}' })
  return {
    async find(slot) {
      return (await table().where(owner(slot)).limit(2).get()).data
    },
    async add(data) {
      return (await table().add({ data }))._id
    },
    async update(_id, revision, data) {
      return (
        await table()
          .where({ ...owner(data.slot), _id, revision })
          .update({ data })
      ).stats.updated
    },
  }
}
export function connect({ env, service }: CloudConfig): Transport {
  return async (data) => {
    const cloud = instance(env)
    const res = await invoke<{ result: unknown }>((cb) =>
      cloud.callFunction({ ...cb, name: service, config: { env }, data }),
    )
    return res.result
  }
}

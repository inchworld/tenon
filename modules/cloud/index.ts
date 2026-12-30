/**
 * @summary 官方云数据库直连与服务端云函数存档传输。
 * @keywords 云存档 云存储 同步 云数据库
 * @support web unsupported 无宿主云服务
 * @limit 集合仅创建者可读写；写入依赖 revision 条件更新；冲突抛 SaveConflict；预览构建禁用直连；传输不可自动重试写入。
 * @example examples/release.ts
 * @verify 双账号隔离、首写竞争、409/冲突、schema 校验。
 */
import { connect, database } from './driver'
import { invoke } from '../bridge/index'
import { previewBuild } from '../environment/index'
export interface CloudConfig {
  env: string
  /** Cloud function name or cloud service ID in the target game. */
  service: string
  path?: string
}
/** Private, creator-only document collection in the game's own environment. */
export interface DatabaseConfig {
  env: string
  collection: string
}
export type Document = { slot: string; revision: number; payload: string }
export interface Documents {
  find(slot: string): Promise<unknown[]>
  add(row: Document): Promise<string>
  update(id: string, revision: number, row: Document): Promise<number>
}
export class SaveConflict extends Error {
  constructor() {
    super('Save conflict')
  }
}

// Store JSON as one field. Partial document updates must not retain removed game fields.
function direct(config: DatabaseConfig): Transport {
  if (!config.collection.trim()) throw Error('Missing cloud collection')
  const docs = database(config)
  // A read immediately before a write already identified the document. The
  // conditional update still compares identity and revision at the database.
  let recent: { slot: string; revision: number; _id: string } | undefined
  const request = <R>(start: () => Promise<R>) =>
    invoke<R>(({ success, fail }) => start().then(success, fail))
  async function find(key: string) {
    const rows = await request(() => docs.find(key))
    if (!Array.isArray(rows)) throw Error('Invalid cloud response')
    if (rows.length > 1) throw Error('Duplicate cloud save')
    if (!rows.length) return
    const row = rows[0] as Document & { _id: string }
    if (
      row?.slot !== key ||
      typeof row._id !== 'string' ||
      !row._id ||
      !Number.isSafeInteger(row.revision) ||
      row.revision < 1 ||
      typeof row.payload !== 'string'
    )
      throw Error('Invalid cloud document')
    return row
  }
  return async (req) => {
    if (previewBuild) throw Error('Cloud database disabled in preview')
    if (req.op === 'read') {
      recent = undefined
      const doc = await find(req.key)
      if (!doc) return { revision: 0 }
      const value = JSON.parse(doc.payload)
      recent = { slot: doc.slot, revision: doc.revision, _id: doc._id }
      return { revision: doc.revision, value }
    }
    const old = recent?.slot === req.key && recent.revision === req.revision ? recent : await find(req.key)
    recent = undefined
    if ((old?.revision ?? 0) !== req.revision) return { conflict: true }
    const row = { slot: req.key, revision: req.revision + 1, payload: JSON.stringify(req.value) }
    if (!Number.isSafeInteger(row.revision)) throw Error('Invalid cloud revision')
    if (old) {
      const updated = await request(() => docs.update(old._id, req.revision, row))
      if (updated === 0) return { conflict: true }
      if (updated !== 1) throw Error('Unconfirmed write')
    } else {
      const id = await request(() => docs.add(row))
      // Never choose arbitrarily between two devices racing to create the first record.
      const created = await find(req.key)
      if (
        !created ||
        created._id !== id ||
        created.revision !== row.revision ||
        created.payload !== row.payload
      )
        throw Error('Unconfirmed write')
    }
    return { revision: row.revision, value: req.value }
  }
}
export type SaveRequest =
  { op: 'read'; key: string } | { op: 'write'; key: string; revision: number; value: unknown }
export type Transport = (request: SaveRequest) => Promise<unknown>
/** Server owns identity and atomic revision checks. Revision zero means absent. */
export function createCloudSave<T>(
  config: CloudConfig | DatabaseConfig,
  valid: (data: unknown) => data is T,
) {
  if (!config.env.trim() || (!('collection' in config) && !config.service.trim()))
    throw Error('Missing cloud configuration')
  const send: Transport = 'collection' in config ? direct(config) : connect(config)
  async function run(req: SaveRequest) {
    if (!req.key.trim()) throw Error('Missing save key')
    const res = (await send(req)) as { revision: number; value?: unknown; conflict?: boolean }
    if (res?.conflict === true) throw new SaveConflict()
    if (!Number.isSafeInteger(res?.revision) || res.revision < 0) throw Error('Invalid cloud revision')
    if (req.op === 'write' && res.revision <= req.revision) throw Error('Unconfirmed write')
    if (res.revision === 0) return { revision: 0, found: false as const }
    if (!valid(res.value)) throw Error('Invalid cloud save')
    return { revision: res.revision, found: true as const, value: res.value }
  }
  return {
    read: (key: string) => run({ op: 'read', key }),
    async write(key: string, value: T, revision: number) {
      if (!Number.isSafeInteger(revision) || revision < 0 || !valid(value)) throw Error('Invalid cloud write')
      const snapshot = JSON.parse(JSON.stringify(value))
      if (!valid(snapshot)) throw Error('Not a JSON save')
      return run({ op: 'write', key, value: snapshot, revision })
    },
  }
}

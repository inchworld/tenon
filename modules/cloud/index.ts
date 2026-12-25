import { connect } from './driver'
export interface CloudConfig {
  env: string
  /** Cloud function name or cloud service ID in the target game. */
  service: string
  path?: string
}
export type SaveRequest =
  { op: 'read'; key: string } | { op: 'write'; key: string; revision: number; value: unknown }
export type Transport = (request: SaveRequest) => Promise<unknown>
/** Server owns identity and atomic revision checks. Revision zero means absent. */
export function createCloudSave<T>(config: CloudConfig, valid: (data: unknown) => data is T) {
  if (!config.env.trim() || !config.service.trim()) throw Error('Missing cloud configuration')
  const send: Transport = connect(config)
  async function run(req: SaveRequest) {
    if (!req.key.trim()) throw Error('Missing save key')
    const res = (await send(req)) as { revision: number; value?: unknown; conflict?: boolean }
    if (res?.conflict === true) throw Error('Save conflict')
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

import type { CloudConfig, Transport, DatabaseConfig, Documents } from './index'
export function database(_config: DatabaseConfig): Documents {
  const unsupported = async () => {
    throw Error('unsupported')
  }
  return { find: unsupported, add: unsupported, update: unsupported }
}
export function connect(_config: CloudConfig): Transport {
  return async () => {
    throw Error('unsupported')
  }
}

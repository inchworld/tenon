import type { CloudConfig, Transport } from './index'
export function connect(_config: CloudConfig): Transport {
  return async () => {
    throw Error('unsupported')
  }
}

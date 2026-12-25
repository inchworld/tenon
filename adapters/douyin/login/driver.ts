import { invoke, type Callbacks } from '../bridge/index'
import type { Credentials } from './index'
declare const tt: { login?(o: Callbacks<Credentials> & { force: boolean }): void }
export function request(force: boolean) {
  return invoke<Credentials>(
    typeof tt !== 'undefined' && tt.login ? (cb) => tt.login!({ ...cb, force }) : undefined,
    60000,
  )
}

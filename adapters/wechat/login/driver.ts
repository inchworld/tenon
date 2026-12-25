import { invoke, type Callbacks } from '../bridge/index'
import type { Credentials } from './index'
declare const wx: { login?(o: Callbacks<Credentials>): void }
export function request(_force: boolean) {
  return invoke<Credentials>(typeof wx !== 'undefined' && wx.login ? (cb) => wx.login!(cb) : undefined, 60000)
}

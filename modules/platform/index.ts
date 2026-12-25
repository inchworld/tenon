import { driver } from './driver'
export type Target = 'web' | 'wechat' | 'douyin'
export type Capability = 'storage' | 'lifecycle' | 'share' | 'rewarded'
export const platform: { readonly target: Target; supports(capability: Capability): boolean } = driver

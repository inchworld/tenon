/**
 * @summary 构建目标与宿主能力探测。
 * @keywords 平台 能力 探测
 * @limit supports 只反映宿主当前环境，不代表授权或投放通过；宿主调用限于适配器。
 * @example examples/start.ts
 * @verify 三端 target 与 supports 能力表。
 */
import { driver } from './driver'
export type Target = 'web' | 'wechat' | 'douyin'
export type Capability =
  | 'storage'
  | 'lifecycle'
  | 'share'
  | 'rewarded'
  | 'banner'
  | 'interstitial'
  | 'launch'
  | 'sidebar'
  | 'device'
  | 'vibrate'
  | 'update'
  | 'analytics'
  | 'login'
  | 'cloud'
  | 'rank'
  | 'recording'
export const platform: { readonly target: Target; supports(capability: Capability): boolean } = driver

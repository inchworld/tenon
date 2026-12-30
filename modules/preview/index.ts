/**
 * @summary 预览测试驱动（仅 --preview 同步时提供）。
 * @keywords 模拟 广告 mock
 * @support web preview 需预览构建与本机环境
 * @support wechat preview 需预览构建与开发或体验环境
 * @support douyin preview 需预览构建与开发或预览环境
 * @limit 只在允许的预览环境返回驱动；正式构建或无法识别保持 undefined，不请求真实平台。
 * @example examples/release.ts
 * @verify 同步预览替换、正式拒绝 mock、三类 mockOutcome。
 */
import type { AdDriver } from '../ad-driver/index'
export type Outcome = 'completed' | 'cancelled' | 'unavailable' | 'noFill'
export function previewAd(_outcome: Outcome): AdDriver | undefined {
  return undefined
}

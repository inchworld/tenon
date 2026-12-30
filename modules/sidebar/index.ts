/**
 * @summary 抖音侧边栏复访检测与打开。
 * @keywords 侧边栏 复访
 * @support web unsupported 无侧边栏
 * @support wechat unsupported 无抖音侧边栏
 * @limit 仅抖音宿主；fromSidebar 只认 homepage + sidebar_card 且导航本身不证明复访。
 * @example examples/release.ts
 * @verify 冷启动、热返回、navigate 拒绝。
 */
import { check, navigate } from './driver'
import { currentEntry, type Entry } from '../launch/index'
/** Navigation by itself never proves re-entry. */
export const fromSidebar = (entry: Entry = currentEntry()) =>
  entry.launch_from === 'homepage' && entry.location === 'sidebar_card'
export const hasSidebar: () => Promise<boolean> = check
export const openSidebar: () => Promise<void> = navigate
